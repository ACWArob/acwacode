// The local chat agent's models that only talk; they cannot run or change anything.
const CHAT_ONLY_MODEL = /^(gemma-basic|gemma-assisted|qwen-deep|basic:.+)$/;

export const isChatOnlyModel = (model: string) => CHAT_ONLY_MODEL.test(model);

// Groq's free tier refuses any request over about 8,000 tokens, prompt and history together.
export const isSmallRequestModel = (model: string) => model.startsWith("groq/");

/** How much of a page one read may give a model, in characters; undefined when it takes it all. */
export const pageReadBudget = (model: string) =>
  isSmallRequestModel(model) ? 3_500 : model === "local-agent" ? 5_500 : undefined;
