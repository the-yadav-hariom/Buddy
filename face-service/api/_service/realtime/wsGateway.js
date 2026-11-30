import crypto from 'node:crypto';
import { metrics } from "../utils/logger.js";
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
/**
 * Lightweight RFC-6455 WebSocket + SSE/Socket-compatible real-time hub.
 * Works natively in Node 24 without external native binaries while streaming
 * binary/JSON camera frames and broadcasting overlay/detection events.
 */
export class RealtimeGateway {
    clients = new Set();
    logger;
    recognition;
    constructor(logger) {
        this.logger = logger;
    }
    attachRecognitionService(service) {
        this.recognition = service;
    }
    attachToServer(server) {
        server.on('upgrade', (req, socket) => {
            const key = req.headers['sec-websocket-key'];
            if (!key) {
                socket.destroy();
                return;
            }
            const accept = crypto.createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
            socket.write([
                'HTTP/1.1 101 Switching Protocols',
                'Upgrade: websocket',
                'Connection: Upgrade',
                `Sec-WebSocket-Accept: ${accept}`,
                '\r\n',
            ].join('\r\n'));
            const client = { socket, id: crypto.randomUUID() };
            this.clients.add(client);
            metrics.activeWsConnections = this.clients.size;
            let buffer = Buffer.alloc(0);
            socket.on('data', (chunk) => {
                buffer = Buffer.concat([buffer, chunk]);
                while (buffer.length >= 2) {
                    const parsed = this.tryDecodeFrame(buffer);
                    if (!parsed)
                        break;
                    buffer = parsed.remaining;
                    if (parsed.opcode === 0x8) {
                        socket.end();
                        break;
                    }
                    if (parsed.opcode === 0x9) {
                        // Ping -> Pong
                        this.sendRawFrame(socket, 0xa, parsed.payload);
                        continue;
                    }
                    if (parsed.opcode === 0x1 || parsed.opcode === 0x2) {
                        this.handleIncomingPayload(parsed.opcode, parsed.payload).catch((err) => {
                            this.logger.warn('WS frame handling error', { err: err instanceof Error ? err.message : String(err) });
                        });
                    }
                }
            });
            const cleanup = () => {
                this.clients.delete(client);
                metrics.activeWsConnections = this.clients.size;
            };
            socket.on('close', cleanup);
            socket.on('error', cleanup);
        });
    }
    async handleIncomingPayload(opcode, payload) {
        if (!this.recognition)
            return;
        if (opcode === 0x1) {
            const msg = JSON.parse(payload.toString('utf8'));
            if (msg.event === 'frame' && msg.imageBase64) {
                const cleaned = msg.imageBase64.replace(/^data:image\/[a-zA-Z0-9+]+;base64,/, '');
                await this.recognition.processFrame({
                    cameraId: msg.cameraId ?? 'CAM-01',
                    imageBuffer: Buffer.from(cleaned, 'base64'),
                    source: 'webcam',
                });
            }
            return;
        }
        // Binary frame: first 32 bytes UTF-8 padded cameraId, rest JPEG/PNG bytes
        if (payload.length > 32) {
            const camId = payload.subarray(0, 32).toString('utf8').replace(/\0+$/, '').trim() || 'CAM-01';
            const imgBuf = payload.subarray(32);
            await this.recognition.processFrame({ cameraId: camId, imageBuffer: imgBuf, source: 'webcam' });
        }
    }
    emit(event, payload) {
        const serialized = Buffer.from(JSON.stringify({ event, data: payload }), 'utf8');
        for (const client of this.clients) {
            if (!client.socket.destroyed) {
                this.sendRawFrame(client.socket, 0x1, serialized);
            }
        }
    }
    sendRawFrame(socket, opcode, payload) {
        const len = payload.length;
        let header;
        if (len < 126) {
            header = Buffer.from([0x80 | opcode, len]);
        }
        else if (len < 65536) {
            header = Buffer.alloc(4);
            header[0] = 0x80 | opcode;
            header[1] = 126;
            header.writeUInt16BE(len, 2);
        }
        else {
            header = Buffer.alloc(10);
            header[0] = 0x80 | opcode;
            header[1] = 127;
            header.writeBigUInt64BE(BigInt(len), 2);
        }
        socket.write(Buffer.concat([header, payload]));
    }
    tryDecodeFrame(buf) {
        if (buf.length < 2)
            return null;
        const opcode = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let payloadLen = buf[1] & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
            if (buf.length < 4)
                return null;
            payloadLen = buf.readUInt16BE(2);
            offset = 4;
        }
        else if (payloadLen === 127) {
            if (buf.length < 10)
                return null;
            payloadLen = Number(buf.readBigUInt64BE(2));
            offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + payloadLen)
            return null;
        const maskKey = masked ? buf.subarray(offset, offset + 4) : null;
        offset += maskLen;
        const payload = Buffer.from(buf.subarray(offset, offset + payloadLen));
        if (maskKey) {
            for (let i = 0; i < payload.length; i += 1) {
                payload[i] ^= maskKey[i % 4];
            }
        }
        return { opcode, payload, remaining: buf.subarray(offset + payloadLen) };
    }
}
