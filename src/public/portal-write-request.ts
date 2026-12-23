import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
    acquireClientRequestLock, canonicalClientRequestFingerprint, normalizeClientRequestId,
} from '../common/utils/client-request-id.util';
import { PortalWriteRequest } from './entities/portal-write-request.entity';

const PORTAL_WRITE_LOCK_NAMESPACE = 17;

export async function runPortalWrite<T, Body extends { client_request_id?: string }>(
    transactionHost: EntityManager | undefined,
    scope: readonly (string | number)[],
    body: Body,
    headerKey: string | undefined,
    write: (manager?: EntityManager) => Promise<T>,
    /**
     * Lọc kết quả thành bản lưu/phát lại (vd. bỏ token, chỉ giữ trường công khai). Lần đầu vẫn trả kết quả gốc.
     * Áp cả khi đọc lại bản đã lưu, để bản lưu dạng cũ (trước khi có bộ lọc) không lộ dữ liệu. Phải idempotent.
     */
    toStoredResponse?: (response: T) => T,
): Promise<T> {
    const { client_request_id, ...payload } = body;
    const requestKey = normalizeClientRequestId(headerKey?.trim() || client_request_id);
    // Không có kết nối (test/ngữ cảnh không DB) → ghi trực tiếp; không khoá → vẫn bọc transaction.
    if (!transactionHost) return write();
    if (!requestKey) return transactionHost.transaction(manager => write(manager));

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
            const replay = previous.response as T;
            return toStoredResponse ? toStoredResponse(replay) : replay;
        }

        const response = await write(manager);
        const stored = toStoredResponse ? toStoredResponse(response) : response;
        await requests.insert({ key_hash: keyHash, request_hash: requestHash, response: stored as object });
        return response;
    });
}
