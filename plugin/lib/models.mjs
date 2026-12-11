/**
 * 模型选择的解析顺序（T06 / D-44）。
 *
 * 单独一个文件是为了能测：优先级一旦写反，症状是「界面显示 A、实际跑 B」，
 * 而这种错在运行时几乎看不出来——账单上只是数字不一样。
 */

/** 把配置里的一段模型选择归一成 `{provider, model, reasoningEffort?}`；不合法就 undefined。 */
export function pickModelSelection(value) {
    if (!value || typeof value !== 'object')
        return undefined;
    if (typeof value.provider !== 'string' || typeof value.model !== 'string')
        return undefined;
    if (!value.provider.trim() || !value.model.trim())
        return undefined;
    return {
        provider: value.provider,
        model: value.model,
        ...(typeof value.reasoningEffort === 'string' ? { reasoningEffort: value.reasoningEffort } : {}),
    };
}

/**
 * 新会话用哪个模型：角色自己的 → `settings.models.default` → 根配置 → 宿主默认。
 *
 * 返回 `source` 是为了让控制台说清「生效的是哪一层」。
 * 注意：**只在建会话时决定**，回合之间不切换（切换会触发压缩检查，见 D-44）。
 *
 * @param {{agentModel?: object, settings?: object, rootConfig?: object}} input
 * @returns {{selection?: {provider: string, model: string, reasoningEffort?: string}, source: string}}
 */
export function chooseModel({ agentModel, settings, rootConfig } = {}) {
    if (agentModel)
        return { selection: agentModel, source: 'agent' };
    const fromSettings = settings && settings.models && settings.models.default;
    if (fromSettings)
        return { selection: fromSettings, source: 'settings' };
    if (rootConfig)
        return { selection: rootConfig, source: 'root-config' };
    return { selection: undefined, source: 'host-default' };
}
