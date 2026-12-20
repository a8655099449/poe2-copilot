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

-- PoB2 的 ConPrintf/print 诊断日志必须隔离到 stderr：
-- stdout 是 JSON-RPC 通道，混入任何非 JSON 行都会让适配器判定协议损坏。
local stderr = io.stderr
print = function(...)
  local parts = {}
  for i = 1, select("#", ...) do
    parts[i] = tostring((select(i, ...)))
  end
  stderr:write(table.concat(parts, "\t"), "\n")
end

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
local patch_version = nil
local missing_descriptions = {}
local native_loadfile = loadfile
local native_open = io.open

local function current_script_dir()
  local info = debug and debug.getinfo and debug.getinfo(1, "S")
  local src = info and info.source or ""
  if src:sub(1, 1) == "@" then
    src = src:sub(2)
  end
  local dir = src:gsub("\\", "/"):match("^(.*)/[^/]+$")
  if dir and dir ~= "" then return dir end
  return "."
end

local function resolve_patch_dir()
  local explicit = os.getenv("POE2_POB_PATCH_DIR")
  if explicit ~= nil and explicit ~= "" then
    local clean = explicit:gsub("[/\\]+$", "")
    local f = native_open(clean .. "/init.lua", "rb")
    if f then
      f:close()
      return clean
    end
    return nil
  end
  local sdir = current_script_dir()
  local candidates = {
    sdir .. "/../../../vendor/pob2-patches",
    pob_dir and (pob_dir:gsub("[/\\]+$", "") .. "/../pob2-patches") or nil,
    sdir .. "/../pob2-patches",
    "vendor/pob2-patches",
  }
  for _, candidate in ipairs(candidates) do
    if type(candidate) == "string" and candidate ~= "" then
      local f = native_open(candidate .. "/init.lua", "rb")
      if f then
        f:close()
        return candidate
      end
    end
  end
  return nil
end

local function load_pob_patches()
  local patch_dir = resolve_patch_dir()
  if not patch_dir then return end
  local chunk, load_err = native_loadfile(patch_dir .. "/init.lua")
  if not chunk then
    stderr:write("[pob2-patches] 编译补丁入口失败，已跳过：", tostring(load_err), "\n")
    return
  end
  local ok_mod, patch_mod = pcall(chunk)
  if not ok_mod or type(patch_mod) ~= "table" or type(patch_mod.apply) ~= "function" then
    stderr:write("[pob2-patches] 加载补丁模块失败，已跳过：", tostring(patch_mod), "\n")
    return
  end
  local ok_apply, summary = pcall(patch_mod.apply, patch_dir)
  if not ok_apply then
    stderr:write("[pob2-patches] 执行补丁失败，已跳过：", tostring(summary), "\n")
    return
  end
  if type(summary) == "table" and type(summary.version) == "string" and summary.version ~= "" then
    patch_version = summary.version
  elseif type(patch_mod.version) == "string" and patch_mod.version ~= "" then
    patch_version = patch_mod.version
  end
end

local function source_path(name)
  if not pob_dir or not name or name:match("^[/\\]") or name:match("^%a:") then return nil end
  return pob_dir .. "/src/" .. name
end

-- A packaged engine can be launched from a directory other than src.
-- 上游文件（如 Launch.lua / HeadlessWrapper.lua）首行可能含 EmmyLua 标记 "#@"，LuaJIT 仅接受 "#!"，统一按源码注释加载。
local function loadfile_resolved(path)
  local chunk, err = native_loadfile(path)
  if chunk then return chunk, err end
  local handle = native_open(path, "rb")
  if not handle then return nil, err end
  local head = handle:read(2)
  if head == "#@" then
    local rest = handle:read("*a") or ""
    handle:close()
    return loadstring("--" .. rest, "@" .. path)
  end
  handle:close()
  return nil, err
end

function loadfile(name)
  local chunk, err = loadfile_resolved(name)
  if chunk or not source_path(name) then return chunk, err end
  return loadfile_resolved(source_path(name))
end

function dofile(name)
  local chunk, err = loadfile(name)
  if not chunk then error(err, 2) end
  return chunk()
end

local function description_missing(name)
  if not name:gsub("\\", "/"):match("^Data/StatDescriptions/") then return false end
  if not name:match("%.lua$") then name = name .. ".lua" end
  local file = native_open(name, "rb") or (source_path(name) and native_open(source_path(name), "rb"))
  if file then file:close(); return false end
  missing_descriptions[name] = true
  return true
end

-- Installed immediately after the upstream SimpleGraphic definitions, before Launch.lua.
function M.install_module_loader()
  local original_load = LoadModule
  local original_pload = PLoadModule
  function PLoadModule(name, ...)
    if description_missing(name) then return "Missing optional stat description: " .. name end
    return original_pload(name, ...)
  end
  function LoadModule(name, ...)
    if description_missing(name) then
      local err, result = PLoadModule(name, ...)
      if err then return {} end
      return result
    end
    return original_load(name, ...)
  end
  -- StatDescriber probes the skill-specific path via io.open before loading it.
  function io.open(name, mode)
    local file, err = native_open(name, mode)
    if file or not name:gsub("\\", "/"):match("^Data/StatDescriptions/") or not source_path(name) then
      return file, err
    end
    return native_open(source_path(name), mode)
  end
end
_G.poe2InstallModuleLoader = M.install_module_loader

-- 版本号优先取 vendor/pob2/manifest.xml，使 ping 在懒加载前就能回报真实版本。
local function read_manifest_version()
  if pob_dir == nil or pob_dir == "" then return nil end
  local handle = io.open(pob_dir .. "/manifest.xml", "r")
  if handle == nil then return nil end
  local content = handle:read("*a")
  handle:close()
  return content and content:match('<Version%s+number="([^"]+)"') or nil
end

local pob_version = read_manifest_version()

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
  local source = handle:read("*a")
  handle:close()
  -- 上游文件首行为 EmmyLua 标记 "#@"，LuaJIT 仅接受 "#!"，需剥离后再编译。
  source = source:gsub("^#@[^\r\n]*[\r\n]*", "")
  source = source:gsub('dofile%("_SimpleGraphic.def.lua"%)',
    'dofile("_SimpleGraphic.def.lua")\npoe2InstallModuleLoader()', 1)
  -- Upstream waits for interactive input on startup failure; RPC must fail immediately.
  source = source:gsub('io%.read%("%*l"%)', 'error("PoB2 initialization failed: " .. tostring(__mainObject__.promptMsg))', 1)
  local user_dir = os.getenv("POE2_POB_USER_DIR")
  if user_dir and user_dir ~= "" then
    -- Headless wrapper installs dummy path functions before launching PoB.
    -- Keep user settings outside the read-only packaged engine tree.
    source = source:gsub('dofile%("_SimpleGraphic.def.lua"%)', 'dofile("_SimpleGraphic.def.lua")\nfunction GetScriptPath() return os.getenv("POE2_POB_USER_DIR") end\nfunction GetRuntimePath() return os.getenv("POE2_POB_USER_DIR") end', 1)
  end
  package.path = table.concat({
    pob_dir .. "/?.lua",
    pob_dir .. "/src/?.lua",
    pob_dir .. "/src/Classes/?.lua",
    pob_dir .. "/runtime/?.lua",
    pob_dir .. "/runtime/lua/?.lua",
    pob_dir .. "/runtime/lua/?/init.lua",
    package.path,
  }, ";")
  -- PoB2 v0.25.0+ 在 Common.lua / EditControl.lua 中 require("lua-utf8")；
  -- pob2-slim 精简引擎不带原生 C DLL，提供纯 Lua UTF-8 兜底。
  if package.preload["lua-utf8"] == nil then
    package.preload["lua-utf8"] = function()
      local function utf8_chars(s)
        local chars = {}
        local starts = {}
        local i, n = 1, #s
        while i <= n do
          local b = string.byte(s, i)
          local len = 1
          if b >= 240 then len = 4
          elseif b >= 224 then len = 3
          elseif b >= 192 then len = 2
          end
          starts[#starts + 1] = i
          chars[#chars + 1] = s:sub(i, i + len - 1)
          i = i + len
        end
        return chars, starts
      end
      return {
        len = function(s)
          local chars = utf8_chars(tostring(s or ""))
          return #chars
        end,
        reverse = function(s)
          local chars = utf8_chars(tostring(s or ""))
          local rev = {}
          for i = #chars, 1, -1 do rev[#rev + 1] = chars[i] end
          return table.concat(rev)
        end,
        sub = function(s, i, j)
          local chars = utf8_chars(tostring(s or ""))
          local n = #chars
          if i < 0 then i = n + i + 1 end
          if i < 1 then i = 1 end
          j = j or n
          if j < 0 then j = n + j + 1 end
          if j > n then j = n end
          if i > j then return "" end
          local out = {}
          for k = i, j do out[#out + 1] = chars[k] end
          return table.concat(out)
        end,
        find = function(s, pat, init, plain)
          s = tostring(s or "")
          local b1, b2 = string.find(s, pat, init, plain)
          if not b1 then return nil end
          local _, starts = utf8_chars(s)
          local c1, c2 = 1, #starts
          for idx = 1, #starts do
            if starts[idx] == b1 then c1 = idx end
            if starts[idx] <= b2 then c2 = idx end
          end
          return c1, c2
        end,
        gsub = string.gsub,
        match = string.match,
        next = function(s, idx, step)
          local _, starts = utf8_chars(tostring(s or ""))
          local pos = 1
          for k = 1, #starts do
            if starts[k] >= (idx or 1) then pos = k break end
          end
          local target = pos + (step or 1)
          return starts[target]
        end,
      }
    end
  end
  local chunk, compile_error = loadstring(source, "@" .. wrapper)
  if chunk == nil then
    return false, "ENGINE_UNAVAILABLE", "编译 HeadlessWrapper 失败：" .. tostring(compile_error)
  end
  local ok, err = pcall(chunk)
  if not ok then
    return false, "ENGINE_UNAVAILABLE", "加载 HeadlessWrapper 失败：" .. tostring(err)
  end
  wrapper_loaded = true
  local app_version = _G.APP_VERSION or _G.version or _G.POB_VERSION
  if app_version ~= nil and app_version ~= "" and tostring(app_version) ~= "unknown" then
    pob_version = tostring(app_version)
  end
  load_pob_patches()
  return true
end

local function load_build(xml)
  local ok, code, message = ensure_wrapper()
  if not ok then return nil, code, message end
  local loader = _G.loadBuildFromXML or _G.LoadBuildFromXML
  if type(loader) ~= "function" then
    return nil, "ENGINE_UNAVAILABLE", "HeadlessWrapper 未暴露 loadBuildFromXML"
  end
  if type(wipeGlobalCache) == "function" then wipeGlobalCache() end
  local loaded, err = pcall(loader, xml, "poe2-copilot")
  if not loaded then
    return nil, "POB_PARSE_FAILED", "PoB2 无法解析该构筑 XML：" .. tostring(err)
  end
  local build = err
  if type(build) ~= "table" then build = _G.build end
  if type(build) ~= "table" then
    return nil, "POB_PARSE_FAILED", "PoB2 未返回 Build 对象（loadBuildFromXML 无返回值）"
  end
  return build
end

local function build_output(build)
  if type(build.calcsTab) ~= "table" then
    return nil, "ENGINE_UNAVAILABLE", "构筑缺少 calcsTab，无法计算面板"
  end
  local ok, err = pcall(function()
    if type(wipeGlobalCache) == "function" then wipeGlobalCache() end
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

-- Stat perturbations share the already reconciled skill/weapon layout.
-- Use the upstream MAIN calculation only (BuildOutput also computes CALCS for the GUI).
local function probe_output(build)
  if type(wipeGlobalCache) == "function" then wipeGlobalCache() end
  local env = build.calcsTab.calcs.buildOutput(build, "MAIN")
  return env and env.player and env.player.output or nil
end

local function first_number(output, keys)
  for _, key in ipairs(keys) do
    local value = output[key]
    if type(value) == "number" then return value end
    if type(value) == "table" and type(value.value) == "number" then return value.value end
  end
  return null
end

-- PoB2 的 FullDPS 仅在显式配置 Full DPS 技能时为正值；
-- 否则回落到主技能的 TotalDPS / CombinedDPS，避免对外误报 0 伤害。
local function first_positive_number(output, keys)
  local fallback = null
  for _, key in ipairs(keys) do
    local value = output[key]
    if type(value) == "table" and type(value.value) == "number" then value = value.value end
    if type(value) == "number" then
      if value > 0 then return value end
      if fallback == null then fallback = value end
    end
  end
  return fallback
end

local function max_resistance(output, element)
  local maximum = output[element .. "ResistMax"]
  if type(maximum) == "number" then return maximum end
  -- PoB2 exposes the gap to the cap even when it omits the cap from its output.
  local overcap = output[element .. "ResistOverCap"]
  local total = output[element .. "ResistTotal"]
  if type(overcap) == "number" and overcap > 0 and type(total) == "number" then
    return total - overcap
  end
  local current = output[element .. "Resist"]
  local missing = output["Missing" .. element .. "Resist"]
  if type(current) == "number" and type(missing) == "number" then return current + missing end
  return null
end

local function panel_from_output(output)
  return {
    fullDps = first_positive_number(output, { "FullDPS", "TotalDPS", "CombinedDPS" }),
    characterStats = {
      strength = first_number(output, { "Str" }),
      dexterity = first_number(output, { "Dex" }),
      intelligence = first_number(output, { "Int" }),
      movementSpeed = type(output.MovementSpeedMod) == "number" and output.MovementSpeedMod * 100 or null,
      life = first_number(output, { "Life" }),
      energyShield = first_number(output, { "EnergyShield" }),
      mana = first_number(output, { "Mana" }),
      armour = first_number(output, { "Armour" }),
      physicalDamageReduction = first_number(output, { "PhysicalDamageReduction" }),
      evasionRating = first_number(output, { "Evasion" }),
      evasionChance = first_number(output, { "EvadeChance" }),
      blockChance = first_number(output, { "EffectiveBlockChance", "BlockChance" }),
      maxPowerCharges = first_number(output, { "PowerChargesMax" }),
      maxFrenzyCharges = first_number(output, { "FrenzyChargesMax" }),
      maxEnduranceCharges = first_number(output, { "EnduranceChargesMax" }),
    },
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
      maxFire = max_resistance(output, "Fire"),
      maxCold = max_resistance(output, "Cold"),
      maxLightning = max_resistance(output, "Lightning"),
      maxChaos = max_resistance(output, "Chaos"),
      overcap = {
        fire = first_number(output, { "FireResistOverCap" }),
        cold = first_number(output, { "ColdResistOverCap" }),
        lightning = first_number(output, { "LightningResistOverCap" }),
        chaos = first_number(output, { "ChaosResistOverCap" }),
      },
    },
    spirit = {
      used = first_number(output, { "SpiritReserved", "SpiritUsed", "Spirit" }),
      max = first_number(output, { "SpiritMax", "MaxSpirit", "Spirit" }),
    },
    recovery = {
      lifePerSecond = first_number(output, { "LifeRegen", "LifeRegenRecovery" }),
      esPerSecond = first_number(output, { "EnergyShieldRegen", "EnergyShieldRegenRecovery" }),
      lifeLeechPerSecond = first_number(output, { "LifeLeechRateTotal", "LifeLeechRate" }),
      esLeechPerSecond = first_number(output, { "EnergyShieldLeechRateTotal", "EnergyShieldLeechRate" }),
      lifeOnHit = first_number(output, { "LifeOnHit" }),
      esOnHit = first_number(output, { "EnergyShieldOnHit" }),
      esRechargePerSecond = first_number(output, { "EnergyShieldRecharge" }),
      esRechargeDelay = first_number(output, { "EnergyShieldRechargeDelay" }),
    },
  }
end

local function engine_warnings(build)
  local warnings = json.array({})
  local seen = {}
  for name in pairs(missing_descriptions) do
    warnings[#warnings + 1] = "Missing optional stat description: " .. name
  end
  table.sort(warnings)
  for _, item in pairs(build.itemsTab.items or {}) do
    for _, field in ipairs({ "implicitModLines", "explicitModLines", "enchantModLines", "runeModLines" }) do
      for _, mod in ipairs(item[field] or {}) do
        if mod.extra and mod.line and not seen[mod.line] then
          seen[mod.line] = true
          warnings[#warnings + 1] = mod.line
        end
      end
    end
  end
  return warnings
end

local function mana_details(output)
  local regen = first_number(output, { "ManaRegenRecovery", "ManaRegen" })
  local leech = first_number(output, { "ManaLeechRateTotal", "ManaLeechRate" })
  local onHit = first_number(output, { "ManaOnHitRate" })
  local perSecond = first_number(output, { "ManaPerSecondCost" })
  local net = null
  if not output.ManaPercentHasCost and not output.ManaPercentPerSecondHasCost
    and perSecond ~= null and regen ~= null and leech ~= null and onHit ~= null then
    net = regen + leech + onHit - perSecond
  end
  return {
    costPerUse = first_number(output, { "ManaCost" }),
    percentCostPerUse = first_number(output, { "ManaPercentCost" }),
    sustainedCost = perSecond,
    percentSustainedCost = first_number(output, { "ManaPercentPerSecondCost" }),
    regenPerSecond = regen,
    leechPerSecond = leech,
    onHitPerSecond = onHit,
    estimatedNetPerSecond = net,
  }
end

local DAMAGE_TYPES = {
  { key = "Physical", id = "physical" },
  { key = "Fire", id = "fire" },
  { key = "Cold", id = "cold" },
  { key = "Lightning", id = "lightning" },
  { key = "Chaos", id = "chaos" },
}

local DAMAGE_TYPE_CAP = {
  physical = "Physical",
  fire = "Fire",
  cold = "Cold",
  lightning = "Lightning",
  chaos = "Chaos",
}

local SKILL_TAG_ORDER = {
  "attack", "spell", "hit", "dot", "melee", "projectile", "area",
  "chaining", "minion", "totem", "trap", "mine", "triggered", "channel",
}

local function round_to_1(value)
  return math.floor(value * 10 + 0.5) / 10
end

local function clamp01(value)
  if value < 0 then return 0 end
  if value > 1 then return 1 end
  return value
end

local function skill_flags(skill)
  local statSet = skill and skill.activeEffect and skill.activeEffect.statSet
  return (statSet and statSet.skillFlags) or (skill and skill.skillFlags) or {}
end

local function expected_hit_types(target_out, flags, skill_data)
  local hands = {}
  if flags.attack and (type(target_out.MainHand) == "table" or type(target_out.OffHand) == "table") then
    if (flags.weapon1Attack or not flags.weapon2Attack) and type(target_out.MainHand) == "table" then
      hands[#hands + 1] = target_out.MainHand
    end
    if flags.weapon2Attack and type(target_out.OffHand) == "table" then
      hands[#hands + 1] = target_out.OffHand
    end
    if #hands == 0 then
      if type(target_out.MainHand) == "table" then hands[#hands + 1] = target_out.MainHand end
      if type(target_out.OffHand) == "table" then hands[#hands + 1] = target_out.OffHand end
    end
  else
    hands[1] = target_out
  end

  local totals = {}
  local sum_all = 0
  local hand_divisor = (#hands > 1 and not (skill_data and skill_data.combinesHitsWhenDualWielding)) and #hands or 1
  for _, dt in ipairs(DAMAGE_TYPES) do
    local sum_dt = 0
    for _, tbl in ipairs(hands) do
      local non_crit = tonumber(tbl[dt.key .. "HitAverage"])
      if non_crit ~= nil then
        local crit_avg = tonumber(tbl[dt.key .. "CritAverage"]) or non_crit
        local crit = clamp01((tonumber(tbl.CritChance) or tonumber(target_out.CritChance) or 0) / 100)
        local hit = clamp01((tonumber(tbl.HitChance) or tonumber(target_out.HitChance) or 100) / 100)
        sum_dt = sum_dt + (non_crit * (1 - crit) + crit_avg * crit) * hit
      end
    end
    sum_dt = sum_dt / hand_divisor
    if sum_dt > 0 and sum_dt < math.huge then
      totals[dt.id] = sum_dt
      sum_all = sum_all + sum_dt
    end
  end

  local types = json.array({})
  for _, dt in ipairs(DAMAGE_TYPES) do
    local val = totals[dt.id]
    if val ~= nil then
      types[#types + 1] = {
        type = dt.id,
        averageHit = val,
        sharePct = sum_all > 0 and round_to_1(val / sum_all * 100) or 0,
      }
    end
  end
  table.sort(types, function(a, b)
    if a.averageHit ~= b.averageHit then return a.averageHit > b.averageHit end
    return a.type < b.type
  end)

  local dominant = #types > 0 and types[1].type or nil
  if dominant == nil then
    local best_ailment = 0
    for _, pair in ipairs({
      { type = "fire", keys = { "TotalIgniteDPS", "IgniteDPS" } },
      { type = "physical", keys = { "TotalBleedDPS", "BleedDPS" } },
      { type = "chaos", keys = { "TotalPoisonDPS", "PoisonDPS" } },
    }) do
      local val = first_number(target_out, pair.keys)
      if type(val) == "number" and val > best_ailment then
        best_ailment = val
        dominant = pair.type
      end
    end
  end
  return types, dominant
end

local function skill_rate_and_type(target_out, flags)
  local hit_speed = type(target_out.HitSpeed) == "number" and target_out.HitSpeed > 0
    and target_out.HitSpeed < math.huge and target_out.HitSpeed or nil
  local base_speed = type(target_out.Speed) == "number" and target_out.Speed > 0
    and target_out.Speed < math.huge and target_out.Speed or nil
  local rate = hit_speed or base_speed or null
  if rate == null then return null, null end
  if hit_speed then return rate, "hit" end
  if flags.triggered then return rate, "trigger" end
  if flags.trap then return rate, "trap" end
  if flags.mine then return rate, "mine" end
  if flags.totem then return rate, "totem" end
  if flags.attack then return rate, "attack" end
  if flags.spell then return rate, "cast" end
  return rate, "hit"
end

local function build_damage_breakdown(skill, target_out, env, flags)
  local types, dominant = expected_hit_types(target_out, flags, skill and skill.skillData)
  local hit_dps = tonumber(target_out.TotalDPS)
  if hit_dps == nil or hit_dps < 0 or hit_dps >= math.huge then hit_dps = 0 end
  local dot_dps = tonumber(target_out.TotalDotDPS)
  if dot_dps == nil or dot_dps < 0 or dot_dps >= math.huge then dot_dps = 0 end
  local total = hit_dps + dot_dps
  local hit_share = total > 0 and round_to_1(hit_dps / total * 100) or 0
  local dot_share = total > 0 and round_to_1(dot_dps / total * 100) or 0

  local rate, rate_type = skill_rate_and_type(target_out, flags)
  local crit_mult = flags.hit and first_number(target_out, { "CritMultiplier" }) or null
  local crit_eff = flags.hit and first_number(target_out, { "CritEffect" }) or null
  local increased_pct = null
  local more_mult = null
  local enemy_res = null
  local pen_pct = null

  if dominant and skill and skill.skillModList then
    local cap = DAMAGE_TYPE_CAP[dominant]
    local mod_names = { "Damage", cap .. "Damage" }
    if dominant == "fire" or dominant == "cold" or dominant == "lightning" then
      mod_names[#mod_names + 1] = "ElementalDamage"
    end
    if flags.area then mod_names[#mod_names + 1] = "AreaDamage" end
    if flags.projectile then mod_names[#mod_names + 1] = "ProjectileDamage" end
    local cfg = skill.skillCfg
    local ok_inc, inc_val = pcall(function() return skill.skillModList:Sum("INC", cfg, unpack(mod_names)) end)
    if ok_inc and type(inc_val) == "number" and inc_val == inc_val then increased_pct = inc_val end
    local ok_more, more_val = pcall(function() return skill.skillModList:More(cfg, unpack(mod_names)) end)
    if ok_more and type(more_val) == "number" and more_val == more_val then more_mult = more_val end
    if env and env.enemy and env.enemy.modDB then
      if dominant == "physical" then
        local ok_r, r_val = pcall(function() return env.enemy.modDB:Sum("BASE", nil, "PhysicalDamageReduction") end)
        if ok_r and type(r_val) == "number" then enemy_res = r_val end
      elseif dominant == "chaos" then
        local ok_r, r_val = pcall(function() return env.enemy.modDB:Sum("BASE", nil, "ChaosResist") end)
        if ok_r and type(r_val) == "number" then enemy_res = r_val end
        local ok_p, p_val = pcall(function() return skill.skillModList:Sum("BASE", cfg, "ChaosPenetration") end)
        if ok_p and type(p_val) == "number" then pen_pct = p_val end
      else
        local ok_r, r_val = pcall(function() return env.enemy.modDB:Sum("BASE", nil, cap .. "Resist", "ElementalResist") end)
        if ok_r and type(r_val) == "number" then enemy_res = r_val end
        local ok_p, p_val = pcall(function()
          return skill.skillModList:Sum("BASE", cfg, cap .. "Penetration", "ElementalPenetration")
        end)
        if ok_p and type(p_val) == "number" then pen_pct = p_val end
      end
    end
  end

  local tags = json.array({})
  for _, tag in ipairs(SKILL_TAG_ORDER) do
    if flags[tag] then tags[#tags + 1] = tag end
  end

  return {
    hitDps = hit_dps,
    dotDps = dot_dps,
    hitSharePct = hit_share,
    dotSharePct = dot_share,
    types = types,
    scaling = {
      rate = rate,
      rateType = rate_type,
      critMultiplier = crit_mult,
      critEffect = crit_eff,
      dominantType = dominant or null,
      increasedPct = increased_pct,
      moreMultiplier = more_mult,
      enemyResistPct = enemy_res,
      penetrationPct = pen_pct,
      skillTags = tags,
    },
  }
end

local function find_cached_skill_env(skill, env)
  if env and env.player and skill == env.player.mainSkill then return env end
  local cache = _G.GlobalCache and _G.GlobalCache.cachedData and _G.GlobalCache.cachedData["MAIN"]
  if type(cache) ~= "table" or not skill or not skill.activeEffect then return nil end
  for _, entry in pairs(cache) do
    local cached_env = entry and entry.Env
    local cached_skill = cached_env and cached_env.player and cached_env.player.mainSkill
    if cached_skill and cached_skill.activeEffect
      and cached_skill.activeEffect.srcInstance == skill.activeEffect.srcInstance
      and cached_skill.activeEffect.grantedEffect == skill.activeEffect.grantedEffect then
      return cached_env
    end
  end
  return nil
end

local function collect_skill_breakdown(env)
  local rows = json.array({})
  local list = env and env.player and env.player.activeSkillList
  if type(list) ~= "table" then return rows, 0 end

  local seen = {}
  local total_dps = 0
  for _, skill in ipairs(list) do
    local sg = skill.socketGroup
    local granted = skill.activeEffect and skill.activeEffect.grantedEffect
    local key = tostring(skill.activeEffect and skill.activeEffect.srcInstance or skill) .. ":" .. tostring(granted and granted.id or "")
    if (not sg or sg.enabled ~= false) and granted and type(granted.name) == "string" and granted.name ~= "" and not seen[key] then
      seen[key] = true
      local skill_env = find_cached_skill_env(skill, env)
      if skill_env and skill_env.player and skill_env.player.output then
        local flags = skill_flags(skill)
        local is_minion = (skill.minion ~= nil) or (flags.minion == true)
        local pout = skill_env.player.output
        local mout = skill_env.minion and skill_env.minion.output
        local use_minion = is_minion and mout and ((tonumber(mout.CombinedDPS) or 0) > 0 or (tonumber(mout.TotalDPS) or 0) > 0)
        local target_out = use_minion and mout or pout
        local hit_dps = tonumber(target_out.TotalDPS) or 0
        local dot_dps = tonumber(target_out.TotalDotDPS) or 0
        if hit_dps < 0 or hit_dps >= math.huge then hit_dps = 0 end
        if dot_dps < 0 or dot_dps >= math.huge then dot_dps = 0 end
        local dps = flags.showAverage and (hit_dps + dot_dps) or tonumber(target_out.CombinedDPS)
        if dps == nil or dps <= 0 then dps = hit_dps + dot_dps end
        if type(dps) == "number" and dps > 0 and dps < math.huge then
          local trig_effect = skill.triggeredBy
          local trig = trig_effect and (
            (trig_effect.srcInstance and trig_effect.srcInstance.nameSpec)
            or (trig_effect.grantedEffect and (trig_effect.grantedEffect.baseTypeName or trig_effect.grantedEffect.name))
          )
          if (type(trig) ~= "string" or trig == "") and skill.skillData and skill.skillData.triggered then
            trig = "triggered"
          end
          local wset = sg and (sg.usingSkillSet == 1 or sg.usingSkillSet == 2) and sg.usingSkillSet or null
          local _, dom = expected_hit_types(target_out, flags, skill.skillData)
          local rate = skill_rate_and_type(target_out, flags)
          local crit_chance = flags.hit and first_number(target_out, { "CritChance" }) or null
          total_dps = total_dps + dps
          rows[#rows + 1] = {
            name = granted.name,
            dps = dps,
            hitDps = hit_dps,
            dotDps = dot_dps,
            sharePct = 0,
            rate = rate,
            critChance = crit_chance,
            triggeredBy = (type(trig) == "string" and trig ~= "") and trig or null,
            isMain = (skill == env.player.mainSkill),
            includedInFullDps = (sg ~= nil and sg.includeInFullDPS == true),
            isMinion = is_minion,
            weaponSet = wset,
            dominantType = dom or null,
          }
        end
      end
    end
  end

  table.sort(rows, function(a, b)
    if a.dps ~= b.dps then return a.dps > b.dps end
    if a.isMain ~= b.isMain then return a.isMain end
    return a.name < b.name
  end)
  for _, row in ipairs(rows) do
    row.sharePct = total_dps > 0 and round_to_1(row.dps / total_dps * 100) or 0
  end
  local total_count = #rows
  for i = total_count, 21, -1 do rows[i] = nil end
  return rows, total_count
end

local function combat_details(output, env)
  local skill = env and env.player and env.player.mainSkill
  local granted = skill and skill.activeEffect and skill.activeEffect.grantedEffect
  local flags = skill_flags(skill)
  local full = type(output.FullDPS) == "number" and output.FullDPS > 0
  -- PoB2's CombinedDPS can contain damage per use for skills displayed as an average.
  local dps = first_positive_number(output, flags.showAverage and { "FullDPS", "TotalDPS" }
    or { "FullDPS", "CombinedDPS", "TotalDPS" })
  local contributions = json.array({})
  if full and type(output.SkillDPS) == "table" then
    for _, entry in ipairs(output.SkillDPS) do
      if type(entry.name) == "string" and entry.name ~= "" and type(entry.dps) == "number"
        and type(entry.count) == "number" then
        local value = entry.dps * entry.count
        if value > 0 and value < math.huge then
          local part = entry.skillPart
          if type(part) ~= "string" or part == "" then part = entry.source end
          table.insert(contributions, {
            name = entry.name,
            part = type(part) == "string" and part ~= "" and part or nil,
            dps = value,
          })
        end
      end
    end
    table.sort(contributions, function(a, b)
      if a.dps ~= b.dps then return a.dps > b.dps end
      if a.name ~= b.name then return a.name < b.name end
      return (a.part or "") < (b.part or "")
    end)
  end
  local count = #contributions
  for i = count, 21, -1 do contributions[i] = nil end
  local function ailment(name)
    return {
      dps = first_number(output, { "Total" .. name .. "DPS", name .. "DPS" }),
      damagePerApplication = first_number(output, { name .. "Damage" }),
    }
  end
  local mainHand = output.MainHand and first_number(output.MainHand, { "AverageHit" }) or null
  local offHand = output.OffHand and first_number(output.OffHand, { "AverageHit" }) or null
  local averageHit = first_number(output, { "AverageHit" })
  local byWeapon
  if averageHit == null then
    if mainHand ~= null and offHand ~= null then
      byWeapon = { mainHand = mainHand, offHand = offHand }
    else
      averageHit = mainHand ~= null and mainHand or offHand
    end
  end
  local is_minion_main = (skill and skill.minion ~= nil) or (flags.minion == true)
  local minion_out = env and env.minion and env.minion.output
  local breakdown_out = (is_minion_main and minion_out and ((tonumber(minion_out.CombinedDPS) or 0) > 0 or (tonumber(minion_out.TotalDPS) or 0) > 0))
    and minion_out or output
  local ok_bd, damage_breakdown = pcall(build_damage_breakdown, skill, breakdown_out, env, flags)
  local ok_sb, skill_breakdown, skill_breakdown_count = pcall(collect_skill_breakdown, env)
  return {
    dps = dps,
    dpsScope = dps ~= null and (full and "full" or "main_skill") or null,
    mainSkill = granted and type(granted.name) == "string" and granted.name ~= "" and granted.name or null,
    averageHit = flags.hit and averageHit or null,
    averageHitByWeapon = flags.hit and byWeapon or nil,
    hitChance = (flags.attack or (flags.hit and output.enemyHasSpellBlock))
      and first_number(output, { "HitChance" }) or null,
    effectiveCritChance = flags.hit and first_number(output, { "CritChance" }) or null,
    ailments = { ignite = ailment("Ignite"), bleed = ailment("Bleed"), poison = ailment("Poison") },
    contributions = contributions,
    contributionCount = count,
    damageBreakdown = ok_bd and damage_breakdown or nil,
    skillBreakdown = ok_sb and skill_breakdown or nil,
    skillBreakdownCount = ok_sb and skill_breakdown_count or nil,
    mana = mana_details(output),
  }
end

local function trim_lower(value)
  if type(value) ~= "string" then return "" end
  return value:gsub("^%s+", ""):gsub("%s+$", ""):lower()
end

local function match_group_active_skill(group, needle, exact)
  local active_idx = 0
  for _, gem in ipairs(group.gemList or {}) do
    if gem.enabled ~= false then
      local effects = {}
      if gem.gemData and gem.gemData.grantedEffect then
        effects[#effects + 1] = gem.gemData.grantedEffect
        for _, extra in ipairs(gem.gemData.additionalGrantedEffects or {}) do
          effects[#effects + 1] = extra
        end
      elseif gem.grantedEffect then
        effects[#effects + 1] = gem.grantedEffect
      end
      local candidates = {
        gem.nameSpec,
        gem.gemData and gem.gemData.name or nil,
        gem.gemData and gem.gemData.baseTypeName or nil,
      }
      if #effects == 0 then
        for _, cand in ipairs(candidates) do
          local norm = trim_lower(cand)
          if norm ~= "" and ((exact and norm == needle) or (not exact and norm:find(needle, 1, true))) then
            return 1
          end
        end
      else
        for _, effect in ipairs(effects) do
          if not effect.support then
            active_idx = active_idx + 1
            local names = {
              effect.name,
              effect.baseTypeName,
              gem.nameSpec,
              gem.gemData and gem.gemData.name or nil,
              gem.gemData and gem.gemData.baseTypeName or nil,
            }
            for _, cand in ipairs(names) do
              local norm = trim_lower(cand)
              if norm ~= "" and ((exact and norm == needle) or (not exact and norm:find(needle, 1, true))) then
                return active_idx
              end
            end
          end
        end
      end
    end
  end
  local label_norm = trim_lower(group.label)
  if label_norm ~= "" and ((exact and label_norm == needle) or (not exact and label_norm:find(needle, 1, true))) then
    return math.max(active_idx, 1)
  end
  return nil
end

local function apply_main_skill_override(build, raw_override)
  local needle = trim_lower(raw_override)
  if needle == "" then return false end
  local groups = build.skillsTab and build.skillsTab.socketGroupList
  if type(groups) ~= "table" or #groups == 0 then return false end

  for _, exact in ipairs({ true, false }) do
    for _, require_enabled in ipairs({ true, false }) do
      for idx, group in ipairs(groups) do
        if not require_enabled or group.enabled ~= false then
          local active_idx = match_group_active_skill(group, needle, exact)
          if active_idx ~= nil then
            build.mainSocketGroup = idx
            if type(build.calcsTab) == "table" and type(build.calcsTab.input) == "table" then
              build.calcsTab.input.skill_number = idx
            end
            group.mainActiveSkill = active_idx
            group.mainActiveSkillCalcs = active_idx
            return true
          end
        end
      end
    end
  end
  return false
end

local function calc_panel(xml, main_skill_override)
  local build, code, message = load_build(xml)
  if build == nil then return nil, code, message end
  if type(main_skill_override) == "string" and #main_skill_override > 0 then
    apply_main_skill_override(build, main_skill_override)
  end
  local output, output_code, output_message = build_output(build)
  if output == nil then return nil, output_code, output_message end
  local panel = panel_from_output(output)
  local env = build.calcsTab.mainEnv
  if env then panel.weaponSetUsed = env.weaponSet end
  panel.combatDetails = combat_details(output, env)
  panel.engineWarnings = engine_warnings(build)
  panel.patchVersion = patch_version or null
  return panel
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
  { stat = "暴击几率", unit = "5% 暴击几率提高", line = "5% increased Critical Hit Chance" },
  { stat = "召唤生物暴击几率", unit = "5% 提高", line = "Minions have 5% increased Critical Hit Chance" },
  { stat = "召唤生物暴击伤害", unit = "10% 提高", line = "Minions have 10% increased Critical Damage Bonus" },
  { stat = "召唤生物伤害", unit = "10% 提高", line = "Minions deal 10% increased Damage" },
  { stat = "召唤生物攻击施法速度", unit = "10% 提高", line = "Minions have 10% increased Attack and Cast Speed" },
  { stat = "召唤生物技能等级", unit = "+1", line = "+1 to Level of all Minion Skills" },
  { stat = "攻击速度", unit = "10% 提高", line = "10% increased Attack Speed" },
  { stat = "施法速度", unit = "10% 提高", line = "10% increased Cast Speed" },
  { stat = "暴击伤害加成", unit = "10% 提高", line = "10% increased Critical Damage Bonus" },
  { stat = "物理伤害", unit = "10% 提高", line = "10% increased Physical Damage" },
  { stat = "元素伤害", unit = "10% 提高", line = "10% increased Elemental Damage" },
  { stat = "法术伤害", unit = "10% 提高", line = "10% increased Spell Damage" },
  { stat = "附加火焰伤害", unit = "10-10", line = "Adds 10 to 10 Fire Damage to Attacks" },
  { stat = "附加冰霜伤害", unit = "10-10", line = "Adds 10 to 10 Cold Damage to Attacks" },
  { stat = "附加闪电伤害", unit = "10-10", line = "Adds 10 to 10 Lightning Damage to Attacks" },
  { stat = "法术技能等级", unit = "+1", line = "+1 to Level of all Spell Skills" },
  { stat = "攻击技能等级", unit = "+1", line = "+1 to Level of all Attack Skills" },
  { stat = "火焰抗性", unit = "+10%", line = "+10% to Fire Resistance" },
  { stat = "冰霜抗性", unit = "+10%", line = "+10% to Cold Resistance" },
  { stat = "闪电抗性", unit = "+10%", line = "+10% to Lightning Resistance" },
  { stat = "混沌抗性", unit = "+10%", line = "+10% to Chaos Resistance" },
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
  return { version = pob_version or null, patchVersion = patch_version or null }
end

local function method_warmup()
  local ok, code, message = ensure_wrapper()
  if not ok then return nil, code, message end
  return { ready = true, version = pob_version or null, patchVersion = patch_version or null }
end

local function method_calc_stats(params)
  if type(params.xml) ~= "string" or #params.xml == 0 then
    return nil, "INVALID_INPUT", "calc_stats 缺少 xml"
  end
  local panel, code, message = calc_panel(params.xml, params.mainSkillOverride)
  if panel == nil then return nil, code, message end
  return panel
end

local function xml_child(parent, name)
  for _, child in ipairs(parent) do
    if type(child) == "table" and child.elem == name then return child end
  end
end

-- Insert a fresh item in the candidate XML and point only the active spec's socket at it.
local function jewel_candidate_xml(xml, node_id, item_text)
  local document, err = common.xml.ParseXML(xml)
  if err or not document or not document[1] then return nil end
  local items = xml_child(document[1], "Items")
  local tree = xml_child(document[1], "Tree")
  if not items or not tree then return nil end
  local specs = {}
  for _, child in ipairs(tree) do
    if type(child) == "table" and child.elem == "Spec" then specs[#specs + 1] = child end
  end
  local spec = specs[math.min(tonumber(tree.attrib.activeSpec) or 1, #specs)]
  if not spec then return nil end
  local next_id = 1
  for _, child in ipairs(items) do
    if type(child) == "table" and child.elem == "Item" then
      next_id = math.max(next_id, (tonumber(child.attrib.id) or 0) + 1)
    end
  end
  table.insert(items, { elem = "Item", attrib = { id = tostring(next_id) }, item_text })
  local sockets = xml_child(spec, "Sockets")
  if not sockets then
    sockets = { elem = "Sockets", attrib = {} }
    table.insert(spec, sockets)
  end
  for index = #sockets, 1, -1 do
    local child = sockets[index]
    if type(child) == "table" and child.elem == "Socket" and tonumber(child.attrib.nodeId) == node_id then
      table.remove(sockets, index)
    end
  end
  table.insert(sockets, { elem = "Socket", attrib = { nodeId = tostring(node_id), itemId = tostring(next_id) } })
  return common.xml.ComposeXML(document[1])
end

local function method_diff_item(params)
  if type(params.xml) ~= "string" or #params.xml == 0 then
    return nil, "INVALID_INPUT", "diff_item 缺少 xml"
  end
  if type(params.slot) ~= "string" or type(params.itemText) ~= "string" then
    return nil, "INVALID_INPUT", "diff_item 需要 slot 与 itemText"
  end
  local jewel_id = tonumber(params.slot:match("^Jewel%s+(%d+)$") or params.slot:match("^插槽%s+(%d+)$"))
  if jewel_id then params.slot = "Jewel " .. jewel_id end

  local build, code, message = load_build(params.xml)
  if build == nil then return nil, code, message end
  local output, output_code, output_message = build_output(build)
  if output == nil then return nil, output_code, output_message end
  local baseline_panel = panel_from_output(output)
  baseline_panel.combatDetails = combat_details(output, build.calcsTab.mainEnv)
  baseline_panel.engineWarnings = engine_warnings(build)
  baseline_panel.patchVersion = patch_version or null

  local items_tab = build.itemsTab
  local slot = type(items_tab) == "table" and type(items_tab.slots) == "table"
    and items_tab.slots[params.slot] or nil
  if slot == nil then
    return nil, "INVALID_INPUT", "未知装备槽位 " .. params.slot
  end

  local parsed_ok, candidate = pcall(function() return new("Item"):Item(params.itemText) end)
  if not parsed_ok or type(candidate) ~= "table" or not candidate.base then
    return nil, "POB_PARSE_FAILED", "PoB2 无法解析候选物品文本：" .. tostring(candidate)
  end
  if type(items_tab.IsItemValidForSlot) == "function"
    and not items_tab:IsItemValidForSlot(candidate, params.slot) then
    return nil, "INVALID_INPUT", "该物品不适用于槽位 " .. params.slot
  end

  local candidate_ok, candidate_output
  local candidate_panel = nil
  if jewel_id then
    local candidate_xml = jewel_candidate_xml(params.xml, jewel_id, params.itemText)
    if not candidate_xml then return nil, "POB_PARSE_FAILED", "无法创建珠宝模拟 XML" end
    local candidate_build, candidate_code, candidate_message = load_build(candidate_xml)
    if not candidate_build then return nil, candidate_code, candidate_message end
    candidate_ok, candidate_output = pcall(function() return build_output(candidate_build) end)
    if candidate_ok and candidate_output ~= nil then
      candidate_panel = panel_from_output(candidate_output)
      candidate_panel.combatDetails = combat_details(candidate_output, candidate_build.calcsTab.mainEnv)
      candidate_panel.engineWarnings = engine_warnings(candidate_build)
      candidate_panel.patchVersion = patch_version or null
    end
  else
    local previous_id = slot.selItemId
    items_tab:AddItem(candidate, true)
    local equipped = pcall(function() slot:SetSelItemId(candidate.id) end)
    if not equipped then
      items_tab:DeleteItem(candidate)
      return nil, "UNSUPPORTED_OPERATION", "无法将候选物品装备到槽位 " .. params.slot
    end
    candidate_ok, candidate_output = pcall(function() return build_output(build) end)
    if candidate_ok and candidate_output ~= nil then
      candidate_panel = panel_from_output(candidate_output)
      candidate_panel.combatDetails = combat_details(candidate_output, build.calcsTab.mainEnv)
      candidate_panel.engineWarnings = engine_warnings(build)
      candidate_panel.patchVersion = patch_version or null
    end
    pcall(function() items_tab:DeleteItem(candidate) end)
    pcall(function() slot:SetSelItemId(previous_id) end)
  end

  if candidate_panel == nil then
    return nil, "ENGINE_UNAVAILABLE",
      "候选装备面板计算失败：" .. tostring(candidate_output)
  end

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
      if type(required) == "number" and required > 0 then
        local actual = first_number(candidate_output, entry.output)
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
  local build, code, message = load_build(params.xml)
  if build == nil then return nil, code, message end
  local output, output_code, output_message = build_output(build)
  if output == nil then return nil, output_code, output_message end
  local baseline_panel = panel_from_output(output)
  local baseline_value = metric_value(baseline_panel, metric)

  -- PoB2 没有 build.modList；自定义词缀统一经 ConfigTab 注入后重建 modList。
  local config_tab = build.configTab
  local config_set = type(config_tab) == "table" and type(config_tab.configSets) == "table"
    and config_tab.configSets[config_tab.activeConfigSetId] or nil
  if type(config_set) ~= "table" or type(config_set.input) ~= "table" then
    return nil, "UNSUPPORTED_OPERATION", "当前 PoB2 版本缺少 ConfigTab 自定义词缀入口"
  end
  local original_custom_mods = config_set.input.customMods

  local original_blocks = config_set.customModsList
  local original_flag = build.modFlag
  local blocks = {}
  local has_block_text = false
  for _, block in ipairs(original_blocks or {}) do
    blocks[#blocks + 1] = block
    if block.enabled ~= false and block.text and #block.text > 0 then has_block_text = true end
  end
  if original_blocks and not has_block_text and original_custom_mods and #original_custom_mods > 0 then
    blocks[#blocks + 1] = { title = "Legacy", text = original_custom_mods, enabled = true }
  end
  local weights = json.array({})
  local probe_warnings = engine_warnings(build)
  for _, stat in ipairs(STAT_LINES) do
    if original_blocks then
      blocks[#blocks + 1] = { title = "Copilot probe", enabled = true, text = stat.line }
      config_set.customModsList = blocks
    else
      config_set.input.customMods = (original_custom_mods or "") .. "\n" .. stat.line
    end
    build.modFlag = true
    local ok = pcall(function()
      config_tab:BuildModList()
      local perturbed_output = probe_output(build)
      if perturbed_output == nil then error("无 mainOutput") end
      local panel = panel_from_output(perturbed_output)
      local gain_value = metric_value(panel, metric) - baseline_value
      local gain_pct = baseline_value ~= 0 and (gain_value / baseline_value) * 100 or 0
      if metric == "balanced" then
        local dps, ehp = baseline_panel.fullDps, baseline_panel.ehp
        local d = type(dps) == "number" and dps > 0 and (panel.fullDps - dps) / dps or 0
        local e = type(ehp) == "number" and ehp > 0 and (panel.ehp - ehp) / ehp or 0
        gain_pct = (d + e) * 50
      end
      weights[#weights + 1] = {
        stat = stat.stat,
        unit = stat.unit,
        gainPct = math.floor(gain_pct * 100) / 100,
        gainValue = metric == "balanced" and null or math.floor(gain_value * 100) / 100,
      }
    end)
    if original_blocks then table.remove(blocks) end
    if not ok then probe_warnings[#probe_warnings + 1] = "Failed stat probe: " .. stat.line end
  end

  config_set.input.customMods = original_custom_mods
  config_set.customModsList = original_blocks
  pcall(function() config_tab:BuildModList(); build_output(build) end)
  build.modFlag = original_flag
  table.sort(weights, function(a, b) return a.gainPct > b.gainPct end)

  return {
    baseline = {
      fullDps = baseline_panel.fullDps,
      ehp = baseline_panel.ehp,
    },
    weights = weights,
    engineWarnings = probe_warnings,
  }
end

local methods = {
  ping = method_ping,
  warmup = method_warmup,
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
  if #line > 0 then
    handle_line(line)
    -- Each request has a new Build object. Discard native traces and obsolete references
    -- between RPCs to avoid retaining stale build-specific JIT state on Windows.
    if jit then jit.flush() end
    collectgarbage("collect")
  end
end
