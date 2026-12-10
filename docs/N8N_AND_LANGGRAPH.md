# n8n and LangGraph Compatibility

`flowbench` reads and patches both `n8n` workflow exports and LangGraph specifications without altering non-LLM nodes, credentials, or graph wiring.

## Supported n8n node types

1. **LangChain Chat Model nodes** (`@n8n/n8n-nodes-langchain.lmChatOpenAi`, `lmChatAnthropic`, `lmChatGoogleGemini`, `lmChatGroq`, `lmChatOllama`):
   - Model field read from `parameters.model.value` (n8n v1.4+ resource locator) or `parameters.model`.
   - Linked to downstream `chainLlm` or `agent` nodes via `connections.<modelNode>.ai_languageModel`.
   - When patching, `flowbench` updates `parameters.model` (preserving object or string structure) and records the provider metadata when switching across model families.
2. **Direct LangChain / Agent nodes with embedded model options** (`@n8n/n8n-nodes-langchain.chainLlm`, `agent`, `openAi`):
   - Reads and patches `parameters.model` or `parameters.options.model`.
3. **HTTP Request LLM nodes** (`n8n-nodes-base.httpRequest`):
   - Detected automatically when URL targets OpenAI, Anthropic, Gemini, OpenRouter, Groq, or Ollama chat completion endpoints, or when `jsonBody` contains a `"model"` field.
   - Patches `"model": "<id>"` inside `parameters.jsonBody` or `parameters.bodyParameters`.

## Supported LangGraph specifications

LangGraph workflows can be provided in JSON or YAML with:
- `nodes`: array of `{ id, label, type, model, promptTemplate, outputSchema, role }`
- `edges`: array of `{ from, to, condition? }`
- `entryPoint`: optional starting node ID

When patching a LangGraph spec, `flowbench` updates each node's `model` (and `provider` if present) and exports a valid `langgraph.optimized.json` alongside a field-level JSON patch diff.
