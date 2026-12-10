export type WorkflowFormat = 'n8n' | 'langgraph';

export type WorkflowNodeRole =
  | 'router'
  | 'extractor'
  | 'reasoner'
  | 'synthesizer'
  | 'verifier'
  | 'branch'
  | 'tool'
  | 'llm';

export interface WorkflowNode {
  id: string;
  name: string;
  originalNodeId: string;
  originalName: string;
  patchTargetNodeName: string;
  rawType: string;
  role: WorkflowNodeRole;
  isLlm: boolean;
  provider: string;
  currentModel: string;
  systemPrompt: string;
  promptTemplate: string;
  outputSchema?: Record<string, unknown>;
  position?: [number, number];
  avgInputTokensHint?: number;
  avgOutputTokensHint?: number;
}

export interface WorkflowEdge {
  from: string;
  to: string;
  edgeType: 'main' | 'ai_languageModel' | 'conditional';
  conditionLabel?: string;
}

export interface WorkflowGraph {
  format: WorkflowFormat;
  name: string;
  version: string;
  nodes: WorkflowNode[];
  llmNodes: WorkflowNode[];
  edges: WorkflowEdge[];
  topologicalOrder: string[];
  rawDocument: Record<string, unknown>;
}

export type ModelMixAssignment = Record<string, string>;

export interface PatchDiffEntry {
  nodeId: string;
  nodeName: string;
  patchTargetNodeName: string;
  fieldPath: string;
  previousModel: string;
  nextModel: string;
  previousProvider: string;
  nextProvider: string;
}

export interface DiffLine {
  type: 'context' | 'removed' | 'added';
  lineNumberBefore?: number;
  lineNumberAfter?: number;
  content: string;
}

export interface PatchResult {
  format: WorkflowFormat;
  patchedDocument: Record<string, unknown>;
  patchedJson: string;
  diffs: PatchDiffEntry[];
  unifiedDiff: DiffLine[];
}
