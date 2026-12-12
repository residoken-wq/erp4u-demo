import React from 'react';
import { PackageKey } from '../../config/packages.ts';
import { handleUnauthorized } from '../../utils/authSession.ts';
import { getAiErrorMessage } from '../../utils/aiErrorMessages.ts';

export function getApiBaseUrl(overrideUrl?: string): string {
  if (overrideUrl) {
    return overrideUrl;
  }
  try {
    return (import.meta as any)?.env?.VITE_API_URL || ((import.meta as any)?.env?.DEV ? 'http://localhost:3000/api' : '/api');
  } catch {
    return '/api';
  }
}

export async function fetchWithAuth(url: string, options: RequestInit = {}): Promise<Response> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.method && options.method !== 'GET') {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(url, { ...options, headers });
  if (response.status === 401) {
    handleUnauthorized();
  }
  return response;
}

export interface CopilotSourceItem {
  type: string;
  id: string;
  label: string;
  path: string;
}

export interface CopilotToolStep {
  tool: string;
  label: string;
}

export interface CopilotDraftItem {
  id: string;
  kind: string;
  title: string;
  summary: string;
}

export interface ConversationItem {
  id: string;
  title: string;
  updated_at: string;
}

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  input_mode?: 'text' | 'voice';
  tool_steps?: CopilotToolStep[] | null;
  sources?: CopilotSourceItem[] | null;
  drafts?: CopilotDraftItem[] | null;
  scans?: any[] | null;
  error_code?: string | null;
  error_package?: string;
  created_at: string;
}

export interface ConversationDetail {
  id: string;
  title: string;
  messages: ConversationMessage[];
}

export type CopilotSseEvent =
  | { type: 'conversation'; data: { id: string; title: string } }
  | { type: 'step'; data: { tool: string; label: string } }
  | { type: 'answer'; data: { message_id: string; content: string; sources?: CopilotSourceItem[]; drafts?: CopilotDraftItem[] } }
  | { type: 'error'; data: { code: string; message: string; package?: string } }
  | { type: 'done'; data: Record<string, never> };

const ERROR_MESSAGES: Record<string, string> = {
  OCR_DISABLED: 'Tính năng đọc ảnh/PDF bằng AI (OCR) đã bị tắt bởi quản trị viên',
  VOICE_DISABLED: 'Tính năng nhập giọng nói đã bị tắt bởi quản trị viên',
  FORBIDDEN: 'Bạn không có quyền thực hiện yêu cầu này',
  INTERNAL: 'Lỗi xử lý từ hệ thống AI, vui lòng thử lại sau',
};

/**
 * Trả về thông điệp lỗi tiếng Việt thân thiện theo mã lỗi hợp đồng
 */
export function getErrorMessageByCode(code?: string | null, fallbackMessage?: string, packageName?: string): string {
  if (code && Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, code)) {
    return ERROR_MESSAGES[code];
  }
  return getAiErrorMessage(code, fallbackMessage, packageName);
}

/**
 * Kiểm tra xem một đường dẫn nguồn (source.path) có an toàn để dùng làm link nội bộ hay không.
 * Phải bắt đầu bằng '/' và tuyệt đối không được chứa '//', 'javascript:', 'http(s):'.
 */
export function isValidSourcePath(path: unknown): path is string {
  if (typeof path !== 'string') return false;
  const trimmed = path.trim();
  if (!trimmed.startsWith('/')) return false;
  if (trimmed.startsWith('//')) return false;
  if (trimmed.includes('//')) return false;
  if (/^(?:javascript|data|vbscript|https?):/i.test(trimmed)) return false;
  return true;
}

/**
 * Kiểm tra xem một liên kết markdown có an toàn không:
 * Chỉ cho phép http(s) hoặc đường dẫn nội bộ bắt đầu bằng '/' (không chứa '//').
 */
export function isValidMarkdownLink(href: unknown): boolean {
  if (typeof href !== 'string') return false;
  const trimmed = href.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('//')) {
    return true;
  }
  return false;
}

/**
 * Tạo các components tuỳ biến cho ReactMarkdown:
 * - Không render thẻ <img> để phòng chống rò rỉ dữ liệu qua URL ảnh động. Thay vào đó hiển thị [ảnh: alt] dạng chữ.
 * - Link ngoài (http/https): hiển thị kèm tên miền (vd `nhãn (example.com)`), giữ rel="noopener noreferrer", target="_blank".
 * - Bỏ thuộc tính `node` trước khi spread props xuống DOM element.
 */
export function createMarkdownComponents(options?: {
  LinkComponent?: React.ComponentType<any>;
}) {
  const LinkComponent = options?.LinkComponent;

  return {
    img: ({ node, alt, ...props }: any) => {
      return React.createElement('span', null, alt ? `[ảnh: ${alt}]` : '[ảnh]');
    },
    a: ({ href, children, node, ...props }: any) => {
      if (!href || !isValidMarkdownLink(href)) {
        return React.createElement('span', null, children);
      }
      if (href.startsWith('/')) {
        if (LinkComponent) {
          return React.createElement(
            LinkComponent,
            {
              to: href,
              style: { color: '#0284c7', textDecoration: 'underline' },
              ...props,
            },
            children,
          );
        }
        return React.createElement(
          'a',
          {
            href,
            style: { color: '#0284c7', textDecoration: 'underline' },
            ...props,
          },
          children,
        );
      }
      let hostname = '';
      try {
        hostname = new URL(href).hostname;
      } catch {
        hostname = '';
      }
      return React.createElement(
        'a',
        {
          href,
          target: '_blank',
          rel: 'noopener noreferrer',
          style: { color: '#0284c7', textDecoration: 'underline' },
          ...props,
        },
        children,
        hostname ? ` (${hostname})` : '',
      );
    },
    table: ({ children, node, ...props }: any) =>
      React.createElement(
        'div',
        { style: { overflowX: 'auto', margin: '8px 0', border: '1px solid #e2e8f0', borderRadius: 6 } },
        React.createElement('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 }, ...props }, children),
      ),
    th: ({ children, node, ...props }: any) =>
      React.createElement(
        'th',
        { style: { background: '#f8fafc', padding: '6px 8px', borderBottom: '1px solid #e2e8f0', textAlign: 'left', fontWeight: 600 }, ...props },
        children,
      ),
    td: ({ children, node, ...props }: any) =>
      React.createElement(
        'td',
        { style: { padding: '6px 8px', borderBottom: '1px solid #f1f5f9' }, ...props },
        children,
      ),
    code: ({ children, node, ...props }: any) =>
      React.createElement(
        'code',
        { style: { background: '#f1f5f9', padding: '1px 5px', borderRadius: 4, fontSize: 12, color: '#b91c1c', fontFamily: 'monospace' }, ...props },
        children,
      ),
  };
}

/**
 * Quản lý vòng đời và huỷ luồng stream Copilot (AbortSignal + Request ID tăng dần).
 */
export class StreamCoordinator {
  private currentRequestId = 0;
  private activeAbortController: AbortController | null = null;

  startRequest(): { requestId: number; signal: AbortSignal } {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    this.currentRequestId += 1;
    this.activeAbortController = new AbortController();
    return {
      requestId: this.currentRequestId,
      signal: this.activeAbortController.signal,
    };
  }

  cancelCurrent(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    this.currentRequestId += 1;
  }

  isCurrent(requestId: number): boolean {
    return this.currentRequestId === requestId;
  }

  getCurrentRequestId(): number {
    return this.currentRequestId;
  }
}

/**
 * Theo dõi mã request tăng dần để tránh race condition khi người dùng thao tác nhanh.
 */
export class RequestTracker {
  private currentRequestId = 0;

  nextRequestId(): number {
    this.currentRequestId += 1;
    return this.currentRequestId;
  }

  isCurrent(requestId: number): boolean {
    return this.currentRequestId === requestId;
  }

  getCurrentRequestId(): number {
    return this.currentRequestId;
  }

  reset(): void {
    this.currentRequestId += 1;
  }
}

/**
 * Bộ phân tích cú pháp stream SSE thuần túy (pure function).
 * Phân tích dữ liệu chunk SSE từ buffer, trả về danh sách sự kiện hoàn chỉnh và phần buffer còn sót lại.
 */
export function parseSseBuffer(buffer: string): { events: CopilotSseEvent[]; remaining: string } {
  const events: CopilotSseEvent[] = [];
  const normalized = buffer.replace(/\r\n/g, '\n');
  const parts = normalized.split('\n\n');

  // Phần tử cuối cùng là đoạn chưa kết thúc bằng \n\n (nếu kết thúc bằng \n\n thì là rỗng)
  const remaining = parts.pop() ?? '';

  for (const part of parts) {
    if (!part.trim()) continue;
    const lines = part.split('\n');
    let eventType: string | null = null;
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventType = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (!eventType && dataLines.length === 0) continue;

    const rawData = dataLines.join('\n');
    let parsedData: any = {};
    if (rawData) {
      try {
        parsedData = JSON.parse(rawData);
      } catch {
        parsedData = rawData;
      }
    }

    switch (eventType) {
      case 'conversation':
        events.push({ type: 'conversation', data: parsedData });
        break;
      case 'step':
        events.push({ type: 'step', data: parsedData });
        break;
      case 'answer':
        events.push({ type: 'answer', data: parsedData });
        break;
      case 'error':
        events.push({ type: 'error', data: parsedData });
        break;
      case 'done':
        events.push({ type: 'done', data: parsedData });
        break;
      default:
        // Nếu không có event: header nhưng có data thì bỏ qua hoặc kiểm tra dữ liệu
        break;
    }
  }

  return { events, remaining };
}

/**
 * Gợi ý các câu hỏi thông minh khi cuộc hội thoại mới / trống,
 * dựa theo danh sách gói tính năng đang bật (SALES, INVENTORY, PRODUCTION, FINANCE, HR).
 * Luôn trả về 2 - 4 câu hỏi.
 */
export function getSuggestedQuestions(isPackageEnabled: (pkg: PackageKey) => boolean): string[] {
  const suggestions: string[] = [];

  if (isPackageEnabled(PackageKey.SALES)) {
    suggestions.push('Doanh thu và khách hàng công nợ cao nhất tháng này?');
  }
  if (isPackageEnabled(PackageKey.INVENTORY)) {
    suggestions.push('Những sản phẩm hay nguyên vật liệu nào sắp hết hàng?');
  }
  if (isPackageEnabled(PackageKey.PRODUCTION)) {
    suggestions.push('Tiến độ và các lệnh sản xuất nào đang trễ hạn?');
  }
  if (isPackageEnabled(PackageKey.FINANCE)) {
    suggestions.push('Tổng hợp thu chi và dòng tiền tháng này?');
  }
  if (isPackageEnabled(PackageKey.HR)) {
    suggestions.push('Thống kê tổng số lượng nhân sự và tình hình chấm công?');
  }

  if (suggestions.length === 0) {
    suggestions.push('Tôi có những công việc hoặc dự án nào cần chú ý?');
    suggestions.push('Tóm tắt tổng quan hoạt động doanh nghiệp hôm nay?');
  }

  return suggestions.slice(0, 4);
}

async function readConversationError(res: Response, fallbackMessage: string): Promise<Error> {
  const data = await res.json().catch(() => null);
  return new Error(getAiErrorMessage(data?.code, data?.message || fallbackMessage, data?.package));
}

/**
 * Lấy danh sách hội thoại
 */
export async function getConversations(baseUrl: string = getApiBaseUrl()): Promise<ConversationItem[]> {
  const res = await fetchWithAuth(`${baseUrl}/ai/v2/conversations`);
  if (!res.ok) throw await readConversationError(res, `Lỗi tải danh sách (${res.status})`);
  return res.json();
}

/**
 * Lấy chi tiết một hội thoại kèm lịch sử tin nhắn
 */
export async function getConversationDetail(id: string, baseUrl: string = getApiBaseUrl()): Promise<ConversationDetail> {
  const res = await fetchWithAuth(`${baseUrl}/ai/v2/conversations/${id}`);
  if (!res.ok) throw await readConversationError(res, `Không thể tải lịch sử cuộc trò chuyện (${res.status})`);
  return res.json();
}

/**
 * Cập nhật tiêu đề hội thoại
 */
export async function updateConversationTitle(id: string, title: string, baseUrl: string = getApiBaseUrl()): Promise<ConversationItem> {
  const res = await fetchWithAuth(`${baseUrl}/ai/v2/conversations/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title }),
  });
  if (!res.ok) throw new Error(`Lỗi đổi tên (${res.status})`);
  return res.json();
}

/**
 * Xoá một cuộc hội thoại
 */
export async function deleteConversation(id: string, baseUrl: string = getApiBaseUrl()): Promise<void> {
  const res = await fetchWithAuth(`${baseUrl}/ai/v2/conversations/${id}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`Lỗi xoá (${res.status})`);
}

/**
 * Gửi tin nhắn và nhận stream SSE phản hồi từ AI Gateway (Cloud).
 * Sử dụng fetch() + ReadableStream, kèm AbortSignal để có thể huỷ giữa chừng.
 */
export async function sendChatMessageStream(params: {
  conversation_id?: string;
  message: string;
  input_mode?: 'text' | 'voice';
  signal?: AbortSignal;
  onEvent: (event: CopilotSseEvent) => void;
  baseUrl?: string;
}): Promise<void> {
  const baseUrl = params.baseUrl || getApiBaseUrl();
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  const response = await fetch(`${baseUrl}/ai/v2/conversations/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'text/event-stream',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      conversation_id: params.conversation_id,
      message: params.message,
      input_mode: params.input_mode || 'text',
    }),
    signal: params.signal,
  });

  if (response.status === 401) {
    handleUnauthorized();
    params.onEvent({
      type: 'error',
      data: { code: 'FORBIDDEN', message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại' },
    });
    params.onEvent({ type: 'done', data: {} });
    return;
  }

  if (!response.ok) {
    const data = await response.json().catch(() => null);
    params.onEvent({
      type: 'error',
      data: {
        code: data?.code || 'HTTP_ERROR',
        message: data?.message || `Lỗi kết nối máy chủ (${response.status})`,
        package: data?.package,
      },
    });
    params.onEvent({ type: 'done', data: {} });
    return;
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('Response stream không khả dụng');
  }

  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const { events, remaining } = parseSseBuffer(buffer);
      buffer = remaining;

      for (const ev of events) {
        params.onEvent(ev);
      }
    }

    if (buffer.trim()) {
      const { events } = parseSseBuffer(buffer + '\n\n');
      for (const ev of events) {
        params.onEvent(ev);
      }
    }
  } finally {
    reader.releaseLock();
  }
}
