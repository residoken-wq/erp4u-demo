export const AI_ASSISTANT_SERVICE = 'AI_ASSISTANT_SERVICE';

export interface RecruitmentCandidatePii {
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  cccd?: string;
  dateOfBirth?: string;
}

export interface AiAssistantBridge {
  parseJDCompetencies(description: string): Promise<any>;
  evaluateAssessment(prompt: string): Promise<any>;
  generateRecruitmentQuestions(jobDescription: string, cvUrl?: string, candidatePii?: RecruitmentCandidatePii): Promise<any>;
}
