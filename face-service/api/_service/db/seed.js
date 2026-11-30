import { loadConfig } from "../config/env.js";
import { SqliteBiometricRepository } from "../repositories/sqlite.repository.js";
import { PgVectorRepository } from "../repositories/pg.repository.js";
import { hashPassword } from "../utils/jwt.js";
import { deterministicEmbedding } from "../utils/vectorMath.js";
export async function seedIfEmpty(repo) {
    // 1. Seed Admin & Staff users
    const adminExists = await repo.findUserByEmail('admin@buddy.ai');
    if (!adminExists) {
        await repo.createUser({
            email: 'admin@buddy.ai',
            full_name: 'Dr. Sarah Vance (Admin)',
            password_hash: hashPassword('Admin@123'),
            role: 'admin',
            is_active: true,
        });
    }
    const staffExists = await repo.findUserByEmail('staff@buddy.ai');
    if (!staffExists) {
        await repo.createUser({
            email: 'staff@buddy.ai',
            full_name: 'Marcus Ops (Staff)',
            password_hash: hashPassword('Staff@123'),
            role: 'staff',
            is_active: true,
        });
    }
    // 2. Seed Cameras
    const existingCams = await repo.listCameras();
    if (existingCams.length === 0) {
        await repo.upsertCamera({
            id: 'CAM-01',
            name: 'Main Lobby Turnstiles (Wide)',
            location: 'Gate A-01 (South)',
            stream_type: 'webcam',
            stream_url: null,
            fps_target: 5,
            is_active: true,
        });
        await repo.upsertCamera({
            id: 'CAM-02',
            name: 'Interview Suite Reception Kiosk',
            location: 'Floor 3 • Suite B',
            stream_type: 'webcam',
            stream_url: null,
            fps_target: 4,
            is_active: true,
        });
        await repo.upsertCamera({
            id: 'CAM-03',
            name: 'North Perimeter Loading Bay',
            location: 'Gate N-03',
            stream_type: 'rtsp',
            stream_url: 'rtsp://edge-cam-03.internal:554/h264',
            fps_target: 4,
            is_active: true,
        });
    }
    // 3. Seed Employees + Embeddings + Today Attendance
    const existingEmps = await repo.listEmployees();
    if (existingEmps.length === 0) {
        const seedEmps = [
            {
                code: 'EMP-1042',
                name: 'Sarah Jenkins',
                email: 'sarah.jenkins@buddy.ai',
                phone: '+971 50 104 2001',
                dept: 'AI Engineering',
                role: 'Principal AI Engineer',
                photo: 'https://lh3.googleusercontent.com/aida-public/AB6AXuDXrqmUfSi0gDHVCz2J11FJmRcbpQVyXdybOfsAbb62ab-JCov5fZyJe_QBYhx97gcB9505SnC6TBdTddbW4FvhbJRIeJ-9hP0LxQkP01WwZ3_6mSir8nz2wMsmColx0ZTEM-55Y5FKCUxp888bAGbzMjnXsFj5dVlim8mFCTSCGJmz7xZD_NMcI_jQYiOrgXQurqLx_niIrZz5Ix2KU3wO2YjPOX_A2wbnRFgPfsTw',
                checkedIn: true,
                conf: 0.994,
                dist: 0.18,
            },
            {
                code: 'EMP-1088',
                name: 'Marcus Vance',
                email: 'marcus.vance@buddy.ai',
                phone: '+971 50 108 8002',
                dept: 'Infrastructure & Core',
                role: 'Platform Architect',
                photo: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAoq8hCR3rc5gxNkUOG9Kb8nEnrY5ZcRX-v1nEzOOiTxdi66fK9YCQvx7MR8iFY2319X9aoIs_4APgDnhe_VYKLJvTdS2gaTGMdWwXUmZLpb2bNQIscMY-GU76bMvS5fR4wv-T01WfgJaddQT432MSCN0mCuGKoY_4gF0dF08e7KCmi8GjY9QgG4qJWOHiUYv9V2P52YeJ8YN7_g6Su7Xza5W26m3WX0biGd7RTfIuk',
                checkedIn: true,
                conf: 0.989,
                dist: 0.16,
            },
            {
                code: 'EMP-0921',
                name: 'Elena Rostova',
                email: 'elena.rostova@buddy.ai',
                phone: '+971 52 092 1003',
                dept: 'Experience Studio',
                role: 'Head of Product Design',
                photo: 'https://lh3.googleusercontent.com/aida-public/AB6AXuBIj972rIaVn_uqEc8o3SPdAjrqC4A0TGYMlnCINk2qFLXdZ-I43-YVV0qs4elZdGw8F_JuFJVCdf0J8xAVUtm08QyMJ4oLYmE9RwH9nE9DWMhqtYtjlg1KM8uk3bjJpgzX5kOkqin8AJpZHjHVtTCOYHHQPYHBQT7kq9R9PAANITKnNZ8lpH9Qvf0OUP4o0ZvD0LPcUNjCae8rkQCp3QH_-MZ8uRH5LTvxLiqJBbR0',
                checkedIn: true,
                conf: 0.991,
                dist: 0.17,
            },
            {
                code: 'EMP-1140',
                name: 'Ananya Rao',
                email: 'ananya.rao@buddy.ai',
                phone: '+971 55 114 0004',
                dept: 'HR Tech',
                role: 'People Operations Partner',
                photo: null,
                checkedIn: false,
                conf: 0.985,
                dist: 0.19,
            },
            {
                code: 'EMP-1192',
                name: 'Lucas Miller',
                email: 'lucas.miller@buddy.ai',
                phone: '+971 58 119 2005',
                dept: 'Edge Infra',
                role: 'Senior DevOps Architect',
                photo: null,
                checkedIn: false,
                conf: 0.978,
                dist: 0.21,
            },
        ];
        for (const e of seedEmps) {
            const created = await repo.createEmployee({
                employee_code: e.code,
                full_name: e.name,
                email: e.email,
                phone: e.phone,
                department: e.dept,
                role_title: e.role,
                profile_photo_url: e.photo,
            });
            await repo.saveEmployeeEmbedding(created.id, deterministicEmbedding(e.code), e.photo);
            if (e.checkedIn) {
                await repo.createAttendanceCheckIn({
                    employee_id: created.id,
                    match_confidence: e.conf,
                    cosine_distance: e.dist,
                    snapshot_url: e.photo,
                    camera_id: 'CAM-01',
                });
            }
        }
    }
    // 4. Seed Candidates + Notifications
    const existingCands = await repo.listCandidates({ limit: 50 });
    if (existingCands.total === 0) {
        const today = new Date().toISOString().slice(0, 10);
        const seedCands = [
            {
                code: 'CAND-0914',
                name: 'Arjun Mehta',
                email: 'arjun.mehta@mlops.io',
                phone: '+1 (555) 392-8819',
                position: 'Senior ML Engineer',
                time: `${today}T11:00:00.000Z`,
                room: '3rd Floor // Suite B',
                status: 'waiting',
                token: '#TK-004',
                msg: 'Registration ACK sent',
                photo: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAZK1uPEXj1Owx631YIUOknGD6nZoditDWEk9Hb5vCcjuoTMJicGYsmlDo9U9HCCA4hVZ4j6HCH6aC5o1KsPlK47tjkw-b5xHdE_kvPhRqjUFwWCCn9JxSzD801YCxzwPVAHzaOPghzGu_xtOiHxDj00sVUkaXgBTfPj3BbJXGvqAPFn1_qOtGgNyxPpuiosX7vsayfXPmY14ezgd23waK27yEIQXhy-KdqrFOSs_of',
            },
            {
                code: 'CAND-0921',
                name: 'Farhan Al-Mansoori',
                email: 'farhan.m@cloud.ae',
                phone: '+971 50 892 1104',
                position: 'Principal Cloud Architect',
                time: `${today}T11:00:00.000Z`,
                room: 'Panel A // Room 302',
                status: 'waiting',
                token: '#TK-9281',
                msg: 'Registration ACK sent',
                photo: 'https://lh3.googleusercontent.com/aida-public/AB6AXuCp256e16hRBDQg0W4VZG-amOh3lASjNG8-GbmhWfdMyzTSzOSUZ_PFcac7ZNnOIm22MW5L1Tc85TiMUrgswBybPUI-0s2KVYIpQ-nCzlSWBo3_X3YSR8jT4GcYXlc0Bx9EZl1785SBn6EJQi_OOmba6dvHzz992sNLp3pJ0RQPq0CkTEzL9JyEUkG7_rc0B6VodlTBhBIU38hzHG4j0C8-hD4RxUp8IYamwYBEm7KA',
            },
            {
                code: 'CAND-0922',
                name: 'Devanand Nair',
                email: 'devanand.nair@platform.io',
                phone: '+971 55 109 4381',
                position: 'Engineering Director - Platform',
                time: `${today}T11:15:00.000Z`,
                room: 'Panel D // Conference 104',
                status: 'notified',
                token: '#TK-8022',
                msg: "'Come In' sent 2m ago",
                photo: 'https://lh3.googleusercontent.com/aida-public/AB6AXuD3bFf9GtYKQOqbHudys6t0k_CQAVPkulMa2XQTA4Z02YgoJqKgtsQXXvp1CpuoNb0WTlZ9tHFRAKGGWyJO6AyMW33X-iHoRC5Y8j07TqBBI1xidN6Hc74mXKD0PSQVp5pKojJ6ZkXm8LhvqOArA54KHTOCatps1IiO_mw_tmI3ZOdm0sNY4tz1-5c2-_e5SUu8JiYwXct1r0mZWRZrlsoSt32Xvy4BdwDBcYuhwosI',
            },
            {
                code: 'CAND-0923',
                name: 'Kofi Mensah',
                email: 'kofi.mensah@design.tech',
                phone: '+971 56 778 2901',
                position: 'Lead Design Technologist',
                time: `${today}T10:30:00.000Z`,
                room: 'Panel A // Room 301',
                status: 'checked_in',
                token: '#TK-7740',
                msg: 'Door unlocked automatically',
                photo: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAxVeoULALAzK0AkAEiXGyRTTSCsqWq-Zq-hySjQmvJSEb09g7vbgVT11IT43jbi5LHH2D5agiATnZAASEqpxkNg8hH0oqPZw8KD6YvW1XtPd8ZEEqph2hCUhHG6w-vvUD9gk7yP64WomjSKTBcfsY8KHOirZckibWiUwhsl4Ub-CxsxQFTtG0ZthZaBsfcWthMb9P5UzivVnh82lteQSuQCjGs8xpoXtt5RRJRZque',
            },
            {
                code: 'CAND-0924',
                name: 'Zainab Al-Hashimi',
                email: 'zainab.h@people.ae',
                phone: '+971 50 112 8847',
                position: 'VP People Operations',
                time: `${today}T12:00:00.000Z`,
                room: 'Panel Executive // Boardroom',
                status: 'waiting',
                token: '#TK-6621',
                msg: 'Registration ACK sent',
                photo: 'https://lh3.googleusercontent.com/aida-public/AB6AXuDjkSdMEwkbgqI8RYQ1hzENCFc8P6WgMD3orb1FY38frqO9HqkZbPglHqaMjHqWJNKMQCkRmjiB0HTshw2G8RWK9A5mIq-jlAMtR-w2JbqYqosGqhhceawSWNOi4ONQcCsbgR5Q37Aw6iS4rYbZjMImlG92O6Y6eWhEztPPUoALLMAmELu9-ju3-fek_Jt95SMKs1OMZvG1WlDXyWTjpDUdZM-IGZcpydcf77tKtI07',
            },
            {
                code: 'CAND-0925',
                name: 'Kenji Takahashi',
                email: 'kenji.t@sre.dev',
                phone: '+971 58 991 3042',
                position: 'SRE Tech Lead',
                time: `${today}T09:30:00.000Z`,
                room: 'Panel B // Room 204',
                status: 'completed',
                token: '#TK-5519',
                msg: 'Exit feedback survey sent',
                photo: 'https://lh3.googleusercontent.com/aida-public/AB6AXuDPAiMbtw54FoX_vS9EDd1ftvTsCDEhlikw-PtGPQ0eRoEkn1zvaCwueB-UhSyXnwBGtPO2e10Eqr-KCTNY_7ScbCD_4xyg3jMP9qAYZMcz-dnOlaJjWT5y5i7lXVBWKug_cyLRL-dBY56su_DJJNyjAJOvSnFyhr2RXH0xXliPbjjPpPb8dBu0zmrFN6-ASun2pyIexS5QOMJ0PXv8RQEQVvqEe2Zx9rTWZKtHdxfg',
            },
        ];
        for (const c of seedCands) {
            const created = await repo.createCandidate({
                candidate_code: c.code,
                full_name: c.name,
                email: c.email,
                phone: c.phone,
                position_applied: c.position,
                interview_time: c.time,
                interview_room: c.room,
                profile_photo_url: c.photo,
            });
            await repo.updateCandidate(created.id, {
                check_in_status: c.status,
                access_token_code: c.token,
                check_in_at: c.status === 'checked_in' ? new Date().toISOString() : null,
                notification_sent_at: new Date().toISOString(),
            });
            await repo.saveCandidateEmbedding(created.id, deterministicEmbedding(c.code), c.photo);
            await repo.createNotification({
                candidate_id: created.id,
                channel: 'whatsapp',
                template: c.msg,
                payload: { room: c.room, token: c.token },
                status: 'delivered',
                provider_message_id: `wamid.seed.${c.code}`,
                error: null,
            });
        }
    }
    // 5. Seed initial unknown detection cluster
    const existingUnknowns = await repo.listUnknownDetections();
    if (existingUnknowns.length === 0) {
        await repo.createOrClusterUnknown({
            embedding: deterministicEmbedding('UNKNOWN-SEED-882'),
            snapshot_url: 'https://lh3.googleusercontent.com/aida-public/AB6AXuDaKp8hybz9_MTC63j0_kq9SdEoefwWDZ8A5IeFIm3d01Ek60ke9twSwI6tGAoi1WU3whPt2bHfah_hDJwamg-89ID0rxtiOKsJgq_W5_oe1CWJ8kYKZz82rWehO6HGVHZS7e17_CnsZh1kCCGmqu3HH13vlLHGryLz5YyLzhyFFvpDAt4ZGQUwQo18eYDs-LZ7sLNJuPGdRvVw0zPzOMEzdmB9pEBt73GuHhjo_izj',
            camera_id: 'CAM-01',
            clusterThreshold: 0.45,
            retentionDays: 30,
        });
    }
}
import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const cfg = loadConfig();
    const repo = cfg.dbDriver === 'postgres' ? new PgVectorRepository(cfg.databaseUrl) : new SqliteBiometricRepository(cfg.sqlitePath);
    repo
        .init()
        .then(() => seedIfEmpty(repo))
        .then(async () => {
        console.log('Seed completed successfully.');
        await repo.close();
    })
        .catch((err) => {
        console.error('Seed failed:', err);
        process.exit(1);
    });
}
