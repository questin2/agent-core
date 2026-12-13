import type {
  PluginCompletionItem,
  PluginCompletionResult,
  PluginId
} from '@agent-demo/protocol'
import type { PluginHost } from '../runtime/host'

/** 基于插件注册表的补全（codex 能力层的静态部分）。 */
export class CompletionService {
  private readonly host: PluginHost

  constructor(host: PluginHost) {
    this.host = host
  }

  complete(prefix: string, pluginId: PluginId | null, limit: number): PluginCompletionResult {
    const needle = prefix.trim().toLowerCase()
    const items: PluginCompletionItem[] = []

    const descriptors = this.host
      .list({ include_disabled: false })
      .filter((descriptor) => (pluginId ? descriptor.plugin_id === pluginId : true))

    for (const descriptor of descriptors) {
      pushIfMatch(items, needle, {
        label: descriptor.plugin_id,
        kind: 'plugin',
        detail: `${descriptor.display_name} · ${descriptor.state}`,
        insert_text: descriptor.plugin_id,
        plugin_id: descriptor.plugin_id,
        capability_id: null
      })
      for (const capability of descriptor.capabilities) {
        pushIfMatch(items, needle, {
          label: capability.name,
          kind: 'capability',
          detail: `${capability.summary}（${descriptor.plugin_id}）`,
          insert_text: capability.name,
          plugin_id: descriptor.plugin_id,
          capability_id: capability.capability_id
        })
        for (const parameter of capability.parameters) {
          pushIfMatch(items, needle, {
            label: parameter.name,
            kind: 'argument',
            detail: `${parameter.type}${parameter.required ? ' · 必填' : ''}${
              parameter.description ? ` · ${parameter.description}` : ''
            }`,
            insert_text: `${parameter.name}=`,
            plugin_id: descriptor.plugin_id,
            capability_id: capability.capability_id
          })
        }
      }
    }

    const snippet: PluginCompletionItem = {
      label: '@gen',
      kind: 'snippet',
      detail: '按自然语言生成并注入插件',
      insert_text: '@gen ',
      plugin_id: null,
      capability_id: null
    }
    if (needle.length === 0 || '@gen'.includes(needle)) {
      items.unshift(snippet)
    }

    return {
      items: items.slice(0, Math.max(1, limit)),
      source: 'registry'
    }
  }
}

function pushIfMatch(
  items: PluginCompletionItem[],
  needle: string,
  item: PluginCompletionItem
): void {
  if (needle.length === 0 || item.label.toLowerCase().includes(needle)) {
    items.push(item)
  }
}
