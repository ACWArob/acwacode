// The local chat agent's models that only talk; they cannot run or change anything.
const CHAT_ONLY_MODEL = /^(gemma-basic|gemma-assisted|qwen-deep|basic:.+)$/;

export const isChatOnlyModel = (model: string) => CHAT_ONLY_MODEL.test(model);
