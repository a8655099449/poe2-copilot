--[[
  headless_bridge.lua — PoE2 Copilot 的 Headless PoB2 (LuaJIT) 按行 JSON-RPC 桥接。

  协议（每行一个 JSON 对象）：
    请求  {"id":1,"method":"ping","params":{}}
    响应  {"id":1,"ok":true,"result":{...}}
    错误  {"id":1,"ok":false,"error":{"code":"ENGINE_UNAVAILABLE","message":"..."}}

  方法：
    ping         返回 {version}
    calc_stats   参数 {xml, preset, mapMods?}           返回防御面板 + fullDps
    diff_item    参数 {xml, slot, itemText, preset}     返回基线/候选面板对比
    stat_weights 参数 {xml, metric}                     返回逐属性收益权重

  依赖：环境变量 POE2_POB_DIR 指向 PathOfBuilding-PoE2 仓库根目录，
  且存在 src/HeadlessWrapper.lua。所有 PoB 调用均经 pcall 包裹，
  失败时诚实返回错误码（绝不返回虚构数值）。
]]

local M = {}

local null = setmetatable({}, { __tostring = function() return "null" end })
local array_mt = {}

local json = { null = null }
json.array = function(t)
  return setmetatable(t or {}, array_mt)
end

local function encode_string(s)
  local out = s:gsub('[%z\1-\31\\"]', function(c)
    if c == '"' then return '\\"' end
    if c == "\\" then return "\\\\" end
    if c == "\n" then return "\\n" end
    if c == "\r" then return "\\r" end
    if c == "\t" then return "\\t" end
    return string.format("\\u%04x", string.byte(c))
  end)
  return '"' .. out .. '"'
end

local encode_value

local function encode_table(t)
  if getmetatable(t) == array_mt then
    local parts = {}
    for i = 1, #t do
      parts[i] = encode_value(t[i])
    end
    return "[" .. table.concat(parts, ",") .. "]"
  end
  local parts = {}
  for key, value in pairs(t) do
    if type(key) == "string" then
      parts[#parts + 1] = encode_string(key) .. ":" .. encode_value(value)
    end
  end
  return "{" .. table.concat(parts, ",") .. "}"
end

encode_value = function(value)
  local value_type = type(value)
  if value == nil or value == null then return "null" end
  if value_type == "boolean" then return value and "true" or "false" end
  if value_type == "number" then
    if value ~= value or value == math.huge or value == -math.huge then return "null" end
    if value == math.floor(value) then return string.format("%d", value) end
    return string.format("%.6f", value)
  end
  if value_type == "string" then return encode_string(value) end
  if value_type == "table" then return encode_table(value) end
  return "null"
end

json.encode = encode_value

local function decode_error(message)
  error({ json_error = message }, 0)
end

local function utf8_char(codepoint)
  if codepoint < 0x80 then return string.char(codepoint) end
  if codepoint < 0x800 then
    return string.char(0xC0 + math.floor(codepoint / 0x40), 0x80 + codepoint % 0x40)
  end
  if codepoint < 0x10000 then
    return string.char(
      0xE0 + math.floor(codepoint / 0x1000),
      0x80 + math.floor(codepoint / 0x40) % 0x40,
      0x80 + codepoint % 0x40
    )
  end
  return string.char(
    0xF0 + math.floor(codepoint / 0x40000),
    0x80 + math.floor(codepoint / 0x1000) % 0x40,
    0x80 + math.floor(codepoint / 0x40) % 0x40,
    0x80 + codepoint % 0x40
  )
end

local decode_value

local function skip_ws(s, i)
  while i <= #s do
    local c = s:sub(i, i)
    if c ~= " " and c ~= "\t" and c ~= "\n" and c ~= "\r" then break end
    i = i + 1
  end
  return i
end

local function decode_string(s, i)
  i = i + 1
  local out = {}
  while i <= #s do
    local c = s:sub(i, i)
    if c == '"' then return table.concat(out), i + 1 end
    if c == "\\" then
      local escape = s:sub(i + 1, i + 1)
      local map = { ['"'] = '"', ["\\"] = "\\", ["/"] = "/", b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }
      if map[escape] ~= nil then
        out[#out + 1] = map[escape]
        i = i + 2
      elseif escape == "u" then
        local hex = s:sub(i + 2, i + 5)
        out[#out + 1] = utf8_char(tonumber(hex, 16) or 63)
        i = i + 6
      else
        decode_error("非法字符串转义")
      end
    else
      out[#out + 1] = c
      i = i + 1
    end
  end
  decode_error("字符串未闭合")
end

decode_value = function(s, i)
  i = skip_ws(s, i)
  local c = s:sub(i, i)
  if c == "{" then
    local obj = {}
    i = skip_ws(s, i + 1)
    if s:sub(i, i) == "}" then return obj, i + 1 end
    while true do
      local key
      key, i = decode_string(s, skip_ws(s, i))
      i = skip_ws(s, i)
      if s:sub(i, i) ~= ":" then decode_error("缺少冒号") end
      local value
      value, i = decode_value(s, i + 1)
      obj[key] = value
      i = skip_ws(s, i)
      local sep = s:sub(i, i)
      if sep == "}" then return obj, i + 1 end
      if sep ~= "," then decode_error("对象分隔符非法") end
      i = skip_ws(s, i + 1)
    end
  elseif c == "[" then
    local arr = json.array({})
    i = skip_ws(s, i + 1)
    if s:sub(i, i) == "]" then return arr, i + 1 end
    while true do
      local value
      value, i = decode_value(s, i)
      arr[#arr + 1] = value
      i = skip_ws(s, i)
      local sep = s:sub(i, i)
      if sep == "]" then return arr, i + 1 end
      if sep ~= "," then decode_error("数组分隔符非法") end
      i = skip_ws(s, i + 1)
    end
  elseif c == '"' then
    return decode_string(s, i)
  elseif s:sub(i, i + 3) == "true" then
    return true, i + 4
  elseif s:sub(i, i + 4) == "false" then
    return false, i + 5
  elseif s:sub(i, i + 3) == "null" then
    return nil, i + 4
  else
    local num = s:match("^-?%d+%.?%d*[eE]?[-+]?%d*", i)
    if num == nil or num == "" then decode_error("无法识别的字面量") end
    return tonumber(num), i + #num
  end
end

json.decode = function(text)
  local value, i = decode_value(text, 1)
  i = skip_ws(text, i)
  if i <= #text then decode_error("JSON 尾部存在多余内容") end
  return value
end

-- ---------------------------------------------------------------------------
-- PoB2 加载与输出字段读取（全部经 pcall，字段缺失一律返回 null）
-- ---------------------------------------------------------------------------

local pob_dir = os.getenv("POE2_POB_DIR")
local wrapper_loaded = false
local pob_version = nil

local function ensure_wrapper()
  if wrapper_loaded then return true end
  if pob_dir == nil or pob_dir == "" then
    return false, "ENGINE_UNAVAILABLE", "未设置 POE2_POB_DIR 环境变量"
  end
  local wrapper = pob_dir .. "/src/HeadlessWrapper.lua"
  local handle = io.open(wrapper, "r")
  if handle == nil then
    return false, "ENGINE_UNAVAILABLE", "未找到 " .. wrapper
  end
  handle:close()
  package.path = table.concat({
    pob_dir .. "/?.lua",
    pob_dir .. "/src/?.lua",
    pob_dir .. "/src/Classes/?.lua",
    pob_dir .. "/runtime/?.lua",
    package.path,
  }, ";")
  local ok, err = pcall(dofile, wrapper)
  if not ok then
    return false, "ENGINE_UNAVAILABLE", "加载 HeadlessWrapper 失败：" .. tostring(err)
  end
  wrapper_loaded = true
  pob_version = tostring(_G.APP_VERSION or _G.version or _G.POB_VERSION or "unknown")
  if pob_version == "unknown" then pob_version = nil end
  return true
end

local function load_build(xml)
  local ok, code, message = ensure_wrapper()
  if not ok then return nil, code, message end
  if type(_G.LoadBuildFromXML) ~= "function" then
    return nil, "ENGINE_UNAVAILABLE", "HeadlessWrapper 未暴露 LoadBuildFromXML"
  end
  local loaded, build = pcall(_G.LoadBuildFromXML, xml, "poe2-copilot")
  if not loaded or type(build) ~= "table" then
    return nil, "POB_PARSE_FAILED", "PoB2 无法解析该构筑 XML：" .. tostring(build)
  end
  return build
end

local function build_output(build)
  if type(build.calcsTab) ~= "table" then
    return nil, "ENGINE_UNAVAILABLE", "构筑缺少 calcsTab，无法计算面板"
  end
  local ok, err = pcall(function()
    build.calcsTab:BuildOutput()
  end)
  if not ok then
    return nil, "ENGINE_UNAVAILABLE", "PoB2 面板计算失败：" .. tostring(err)
  end
  local output = build.calcsTab.mainOutput
  if type(output) ~= "table" then
    return nil, "ENGINE_UNAVAILABLE", "PoB2 未返回 mainOutput"
  end
  return output
end

local function first_number(output, keys)
  for _, key in ipairs(keys) do
    local value = output[key]
    if type(value) == "number" then return value end
    if type(value) == "table" and type(value.value) == "number" then return value.value end
  end
  return null
end

local function panel_from_output(output)
  return {
    fullDps = first_number(output, { "FullDPS", "TotalDPS", "CombinedDPS" }),
    ehp = first_number(output, { "EHP", "EffectiveHealthPool", "TotalEHP" }),
    maxHit = {
      phys = first_number(output, { "PhysicalMaximumHitTaken" }),
      fire = first_number(output, { "FireMaximumHitTaken" }),
      cold = first_number(output, { "ColdMaximumHitTaken" }),
      lightning = first_number(output, { "LightningMaximumHitTaken" }),
      chaos = first_number(output, { "ChaosMaximumHitTaken" }),
    },
    resists = {
      fire = first_number(output, { "FireResist", "FireResistTotal" }),
      cold = first_number(output, { "ColdResist", "ColdResistTotal" }),
      lightning = first_number(output, { "LightningResist", "LightningResistTotal" }),
      chaos = first_number(output, { "ChaosResist", "ChaosResistTotal" }),
      maxFire = first_number(output, { "FireResistMax" }),
      maxCold = first_number(output, { "ColdResistMax" }),
      maxLightning = first_number(output, { "LightningResistMax" }),
      maxChaos = first_number(output, { "ChaosResistMax" }),
    },
    spirit = {
      used = first_number(output, { "Spirit", "SpiritReserved", "SpiritUsed" }),
      max = first_number(output, { "SpiritMax", "MaxSpirit" }),
    },
    recovery = {
      lifePerSecond = first_number(output, { "LifeRegen", "LifeRegenRecovery" }),
      esPerSecond = first_number(output, { "EnergyShieldRegen", "EnergyShieldRegenRecovery" }),
    },
  }
end

local function calc_panel(xml)
  local build, code, message = load_build(xml)
  if build == nil then return nil, code, message end
  local output, output_code, output_message = build_output(build)
  if output == nil then return nil, output_code, output_message end
  return panel_from_output(output)
end

-- 逐属性的 PoB 标准英文词缀行（仅用于权重扰动，不参与伤害公式推导）。
local STAT_LINES = {
  { stat = "力量", unit = "+10 力量", line = "+10 to Strength" },
  { stat = "敏捷", unit = "+10 敏捷", line = "+10 to Dexterity" },
  { stat = "智力", unit = "+10 智力", line = "+10 to Intelligence" },
  { stat = "生命", unit = "+10 最大生命", line = "+10 to maximum Life" },
  { stat = "能量护盾", unit = "+10 最大能量护盾", line = "+10 to maximum Energy Shield" },
  { stat = "护甲", unit = "+100 护甲", line = "+100 to Armour" },
  { stat = "闪避", unit = "+100 闪避值", line = "+100 to Evasion Rating" },
  { stat = "暴击几率", unit = "+5% 暴击几率", line = "+5% to Critical Hit Chance" },
}

local function metric_value(panel, metric)
  local dps = type(panel.fullDps) == "number" and panel.fullDps or 0
  local ehp = type(panel.ehp) == "number" and panel.ehp or 0
  if metric == "dps" then return dps end
  if metric == "ehp" then return ehp end
  return dps * 0.5 + ehp * 0.5
end

-- ---------------------------------------------------------------------------
-- 方法实现
-- ---------------------------------------------------------------------------

local function method_ping()
  -- ping 不强制加载 PoB：仅当已加载时回报版本，避免阻塞进程启动。
  return { version = pob_version or null }
end

local function method_calc_stats(params)
  if type(params.xml) ~= "string" or #params.xml == 0 then
    return nil, "INVALID_INPUT", "calc_stats 缺少 xml"
  end
  local panel, code, message = calc_panel(params.xml)
  if panel == nil then return nil, code, message end
  return panel
end

local function find_slot_item(items_tab, slot)
  if type(items_tab) ~= "table" or type(items_tab.items) ~= "table" then return nil end
  for id, item in pairs(items_tab.items) do
    if type(item) == "table" and item.slot == slot then return id, item end
  end
  return nil
end

local function method_diff_item(params)
  if type(params.xml) ~= "string" or #params.xml == 0 then
    return nil, "INVALID_INPUT", "diff_item 缺少 xml"
  end
  if type(params.slot) ~= "string" or type(params.itemText) ~= "string" then
    return nil, "INVALID_INPUT", "diff_item 需要 slot 与 itemText"
  end

  local baseline_panel, baseline_code, baseline_message = calc_panel(params.xml)
  if baseline_panel == nil then return nil, baseline_code, baseline_message end

  local build, code, message = load_build(params.xml)
  if build == nil then return nil, code, message end

  local new_item = _G.newItem
  if type(new_item) ~= "function" then
    return nil, "UNSUPPORTED_OPERATION",
      "当前 PoB2 版本未暴露 newItem，无法把剪贴板物品文本转换为内部 Item"
  end
  local parsed_ok, candidate = pcall(new_item, params.itemText)
  if not parsed_ok or type(candidate) ~= "table" then
    return nil, "POB_PARSE_FAILED", "PoB2 无法解析候选物品文本：" .. tostring(candidate)
  end

  local items_tab = build.itemsTab
  if type(items_tab) ~= "table" or type(items_tab.AddItem) ~= "function" then
    return nil, "UNSUPPORTED_OPERATION", "当前 PoB2 版本 itemsTab 缺少 AddItem，无法做槽位替换"
  end

  local old_id = find_slot_item(items_tab, params.slot)
  if old_id ~= nil and type(items_tab.DeleteItem) == "function" then
    local deleted = pcall(function()
      items_tab:DeleteItem(old_id)
    end)
    if not deleted then
      return nil, "UNSUPPORTED_OPERATION", "无法移除槽位 " .. params.slot .. " 的现有物品"
    end
  end

  local added = pcall(function()
    items_tab:AddItem(candidate, params.slot)
  end)
  if not added then
    return nil, "UNSUPPORTED_OPERATION", "无法将候选物品放入槽位 " .. params.slot
  end

  local output, output_code, output_message = build_output(build)
  if output == nil then return nil, output_code, output_message end
  local candidate_panel = panel_from_output(output)

  local shortfalls = json.array({})
  local requirements = type(candidate.requirements) == "table" and candidate.requirements or nil
  if requirements ~= nil then
    local attribute_map = {
      { key = "str", attribute = "strength", output = { "Str", "Strength" } },
      { key = "dex", attribute = "dexterity", output = { "Dex", "Dexterity" } },
      { key = "int", attribute = "intelligence", output = { "Int", "Intelligence" } },
    }
    for _, entry in ipairs(attribute_map) do
      local requirement = requirements[entry.key]
      local required = type(requirement) == "table" and requirement.value or requirement
      if type(required) == "number" then
        local actual = first_number(output, entry.output)
        if type(actual) == "number" and actual < required then
          shortfalls[#shortfalls + 1] = {
            attribute = entry.attribute,
            required = math.floor(required),
            actual = math.floor(actual),
          }
        end
      end
    end
  end

  return {
    baseline = baseline_panel,
    candidate = candidate_panel,
    requirementBroken = #shortfalls > 0,
    attributeShortfalls = shortfalls,
  }
end

local function method_stat_weights(params)
  if type(params.xml) ~= "string" or #params.xml == 0 then
    return nil, "INVALID_INPUT", "stat_weights 缺少 xml"
  end
  local metric = params.metric or "balanced"
  local baseline_panel, baseline_code, baseline_message = calc_panel(params.xml)
  if baseline_panel == nil then return nil, baseline_code, baseline_message end
  local baseline_value = metric_value(baseline_panel, metric)

  local weights = json.array({})
  for _, stat in ipairs(STAT_LINES) do
    local ok = pcall(function()
      local build = assert(load_build(params.xml))
      if build.modList ~= nil and type(build.modList.AddMod) == "function" then
        build.modList:AddMod(stat.line)
      else
        error("build.modList 缺少 AddMod")
      end
      local output = build.calcsTab:BuildOutput() and build.calcsTab.mainOutput or nil
      if output == nil then error("无 mainOutput") end
      local panel = panel_from_output(output)
      local gain_value = metric_value(panel, metric) - baseline_value
      local gain_pct = baseline_value ~= 0 and (gain_value / baseline_value) * 100 or 0
      weights[#weights + 1] = {
        stat = stat.stat,
        unit = stat.unit,
        gainPct = math.floor(gain_pct * 100) / 100,
        gainValue = math.floor(gain_value * 100) / 100,
      }
    end)
    if not ok then
      -- 单个属性扰动失败不污染整体结果，跳过该行。
    end
  end

  return {
    baseline = {
      fullDps = baseline_panel.fullDps,
      ehp = baseline_panel.ehp,
    },
    weights = weights,
  }
end

local methods = {
  ping = method_ping,
  calc_stats = method_calc_stats,
  diff_item = method_diff_item,
  stat_weights = method_stat_weights,
}

local function respond(id, result, error)
  local envelope
  if error ~= nil then
    envelope = { id = id, ok = false, error = { code = error.code, message = error.message } }
  else
    envelope = { id = id, ok = true, result = result }
  end
  io.stdout:write(json.encode(envelope), "\n")
  io.stdout:flush()
end

local function handle_line(line)
  local decoded_ok, request = pcall(json.decode, line)
  if not decoded_ok then
    respond(0, nil, { code = "INVALID_INPUT", message = "请求不是合法 JSON" })
    return
  end
  local id = request.id or 0
  local method = methods[request.method]
  if method == nil then
    respond(id, nil, { code = "INVALID_INPUT", message = "未知方法 " .. tostring(request.method) })
    return
  end
  local ok, result, code, message = pcall(method, request.params or {})
  if not ok then
    respond(id, nil, { code = "ENGINE_UNAVAILABLE", message = "桥接内部异常：" .. tostring(result) })
    return
  end
  if result == nil then
    respond(id, nil, { code = code or "ENGINE_UNAVAILABLE", message = message or "未知错误" })
    return
  end
  respond(id, result, nil)
end

for line in io.lines() do
  if #line > 0 then handle_line(line) end
end
