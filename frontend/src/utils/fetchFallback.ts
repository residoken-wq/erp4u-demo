import { getAiErrorMessage } from './aiErrorMessages.ts';

type ListErrorResponse = {
  status?: number;
  data?: { package?: string; requiredPackage?: string };
};

export function getListErrorResponse(error: unknown): ListErrorResponse | undefined {
  return (error as { response?: ListErrorResponse } | null | undefined)?.response;
}

export function classifyListError(error: unknown): { data: []; unavailableMessage: string | null } {
  const response = getListErrorResponse(error);
  switch (response?.status) {
    case 402:
      return {
        data: [],
        unavailableMessage: getAiErrorMessage(
          'PACKAGE_REQUIRED',
          undefined,
          response.data?.package || response.data?.requiredPackage,
        ),
      };
    case 403:
      return { data: [], unavailableMessage: 'Bạn không có quyền xem dữ liệu này' };
    default:
      return { data: [], unavailableMessage: null };
  }
}
