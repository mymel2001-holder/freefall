'use strict';
// Provider adapters. To support another OpenAI-style provider, add an entry that
// overrides how the URL, headers or body are built.

const openaiCompatible = {
  id: 'openai-compatible',
  buildUrl(config) {
    const base = config.baseUrl.trim().replace(/\/+$/, '');
    return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  },
  buildHeaders(apiKey) {
    // Local servers (Ollama, LM Studio, llama.cpp) often need no key at all.
    return apiKey ? { authorization: `Bearer ${apiKey}` } : {};
  },
  buildBody({ model, messages, tools, stream, extraParams }) {
    const body = { ...extraParams, model, messages, stream };
    if (tools?.length) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }
    return body;
  }
};

const azureOpenai = {
  ...openaiCompatible,
  id: 'azure-openai',
  // Base URL: https://<resource>.openai.azure.com/openai/deployments/<deployment>
  buildUrl(config) {
    const url = new URL(openaiCompatible.buildUrl(config));
    url.searchParams.set('api-version', config.apiVersion || '2024-10-21');
    return url.toString();
  },
  buildHeaders(apiKey) {
    return apiKey ? { 'api-key': apiKey } : {};
  }
};

const ADAPTERS = { 'openai-compatible': openaiCompatible, 'azure-openai': azureOpenai };

module.exports = { ADAPTERS };
