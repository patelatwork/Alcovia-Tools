// Every refusal a tool can give. The four codes are fixed by the API contract;
// the message is written for the model that will read it.
export class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const forbidden = (message) => new ToolError('forbidden', message);
export const notFound = (message) => new ToolError('not_found', message);
export const invalid = (message) => new ToolError('invalid_request', message);
export const clarify = (message) => new ToolError('needs_clarification', message);
