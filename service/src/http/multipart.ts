export interface ParsedFile {
  fieldname: string;
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}

export interface ParsedMultipart {
  fields: Record<string, string>;
  files: Record<string, ParsedFile[]>;
}

export function parseMultipartBuffer(bodyBuffer: Buffer, contentType: string): ParsedMultipart {
  const fields: Record<string, string> = {};
  const files: Record<string, ParsedFile[]> = {};

  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) return { fields, files };

  const boundaryBuf = Buffer.from(`--${boundaryMatch[1] ?? boundaryMatch[2]}`, 'latin1');
  let pos = bodyBuffer.indexOf(boundaryBuf);
  if (pos === -1) return { fields, files };

  while (pos !== -1) {
    pos += boundaryBuf.length;
    if (bodyBuffer.subarray(pos, pos + 2).toString('latin1') === '--') break;
    if (bodyBuffer.subarray(pos, pos + 2).toString('latin1') === '\r\n') pos += 2;

    const nextBoundary = bodyBuffer.indexOf(boundaryBuf, pos);
    if (nextBoundary === -1) break;

    let partEnd = nextBoundary;
    if (bodyBuffer.subarray(partEnd - 2, partEnd).toString('latin1') === '\r\n') {
      partEnd -= 2;
    }

    const headerEnd = bodyBuffer.indexOf(Buffer.from('\r\n\r\n', 'latin1'), pos);
    if (headerEnd === -1 || headerEnd >= partEnd) {
      pos = nextBoundary;
      continue;
    }

    const headerStr = bodyBuffer.subarray(pos, headerEnd).toString('utf8');
    const contentBuf = bodyBuffer.subarray(headerEnd + 4, partEnd);

    const nameMatch = headerStr.match(/name="([^"]+)"/i);
    if (nameMatch) {
      const fieldName = nameMatch[1];
      const fileMatch = headerStr.match(/filename="([^"]*)"/i);
      if (fileMatch && fileMatch[1]) {
        const typeMatch = headerStr.match(/Content-Type:\s*([^\r\n]+)/i);
        const entry: ParsedFile = {
          fieldname: fieldName,
          originalname: fileMatch[1],
          mimetype: typeMatch ? typeMatch[1].trim() : 'application/octet-stream',
          buffer: contentBuf,
        };
        if (!files[fieldName]) files[fieldName] = [];
        files[fieldName].push(entry);
      } else {
        fields[fieldName] = contentBuf.toString('utf8');
      }
    }

    pos = nextBoundary;
  }

  return { fields, files };
}
