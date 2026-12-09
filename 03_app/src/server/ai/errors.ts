const errors = {
  AI_CONFIG: [500, '서버 AI 설정을 확인해 주세요.'],
  AI_INPUT: [422, 'AI에 보낼 자료의 범위나 버전을 확인해 주세요.'],
  AI_INVALID_OUTPUT: [502, 'AI 응답의 형식이나 원문 근거를 확인하지 못했습니다.'],
  AI_UNAVAILABLE: [503, 'AI 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.'],
  AI_RATE_LIMIT: [429, 'AI 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.'],
  AI_TIMEOUT: [504, 'AI 응답 대기 시간이 지났습니다. 다시 시도해 주세요.'],
  AI_CANCELLED: [499, 'AI 요청이 취소되었습니다.'],
} as const;

export class AiProviderError extends Error {
  readonly status: number;
  constructor(readonly code: keyof typeof errors) {
    super(errors[code][1]);
    this.name = 'AiProviderError';
    this.status = errors[code][0];
  }
}
