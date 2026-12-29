export type { TemplateId, TemplateDef, TemplateLabelMap, CanvasTemplateState } from './types';
export { TEMPLATE_IDS, isTemplateId, resolveTemplateId } from './types';
export {
  TEMPLATES, getTemplate, kindLabelFor, sectionLabelFor, rootLabelFor, mergeLabels, withDefaultTemplate,
} from './defs';
export { buildSystemPrompt, buildSynthesisPrompt, systemPromptForTemplate } from './prompts';
