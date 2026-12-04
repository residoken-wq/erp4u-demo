export type FeedbackKind = 'up' | 'down';

export type FeedbackSessionMap = Record<string, FeedbackKind>;

/**
 * Kiểm tra xem bài viết đã được gửi phản hồi trong phiên hiện tại chưa.
 * Trả về true nếu chưa gửi (có thể gửi), false nếu đã gửi (chặn gửi lặp).
 */
export function canSubmitFeedback(
  submittedMap: FeedbackSessionMap,
  articleId: string,
): boolean {
  if (!articleId || typeof articleId !== 'string') return false;
  return !submittedMap[articleId];
}

export interface ApiPostClient {
  post: (url: string, data?: any) => Promise<any>;
}

/**
 * Gửi phản hồi Thích / Không thích cho bài viết hướng dẫn.
 * Chặn bấm lặp nếu bài viết đã được gửi trong phiên hiện tại.
 * Lỗi mạng được bắt và trả về thông tin lỗi, không ném ngoại lệ làm gián đoạn người đọc.
 */
export async function submitHelpFeedback(
  api: ApiPostClient,
  articleId: string,
  kind: FeedbackKind,
  submittedMap: FeedbackSessionMap,
): Promise<{
  success: boolean;
  alreadySubmitted?: boolean;
  error?: any;
  nextMap: FeedbackSessionMap;
}> {
  if (!canSubmitFeedback(submittedMap, articleId)) {
    return {
      success: false,
      alreadySubmitted: true,
      nextMap: submittedMap,
    };
  }

  try {
    await api.post('/help/feedback', { articleId, kind });
    return {
      success: true,
      nextMap: {
        ...submittedMap,
        [articleId]: kind,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err,
      nextMap: submittedMap,
    };
  }
}
