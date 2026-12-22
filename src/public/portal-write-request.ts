import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
    acquireClientRequestLock, canonicalClientRequestFingerprint, normalizeClientRequestId,
} from '../common/utils/client-request-id.util';
import { PortalWriteRequest } from './entities/portal-write-request.entity';

const PORTAL_WRITE_LOCK_NAMESPACE = 17;

export async function runPortalWrite<T, Body extends { client_request_id?: string }>(
    transactionHost: EntityManager,
    scope: readonly (string | number)[],
    body: Body,
    headerKey: string | undefined,
    write: (manager?: EntityManager) => Promise<T>,
    /** Chuyển kết quả lần đầu thành bản lưu/phát lại (vd. bỏ token). Lần đầu vẫn trả kết quả gốc. */
    toStoredResponse?: (response: T) => T,
): Promise<T> {
    const { client_request_id, ...payload } = body;
    const requestKey = normalizeClientRequestId(headerKey?.trim() || client_request_id);
    if (!requestKey) return write();

    const keyHash = canonicalClientRequestFingerprint([...scope, requestKey]);
    const requestHash = canonicalClientRequestFingerprint(payload);
    return transactionHost.transaction(async manager => {
        await acquireClientRequestLock(manager, PORTAL_WRITE_LOCK_NAMESPACE, keyHash, manager.connection.options.type);
        const requests = manager.getRepository(PortalWriteRequest);
        const previous = await requests.findOneBy({ key_hash: keyHash });
        if (previous) {
            if (previous.request_hash !== requestHash) {
                throw new ConflictException('Mã yêu cầu đã được dùng cho nội dung khác.');
            }
            return previous.response as T;
        }

        const response = await write(manager);
        const stored = toStoredResponse ? toStoredResponse(response) : response;
        await requests.insert({ key_hash: keyHash, request_hash: requestHash, response: stored as object });
        return response;
    });
}
