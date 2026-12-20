--[[
  init.lua — PoE 2 1.0 可插拔增量数据补丁层入口。
  由 packages/pob-bridge/lua/headless_bridge.lua 在 HeadlessWrapper.lua 加载完成后通过 pcall 调用。
]]

local PATCH_VERSION = "1.0-pob2-compat.1"

local function load_patch_module(patch_dir, filename)
  local path = patch_dir .. "/" .. filename
  local chunk, err = loadfile(path)
  if not chunk then
    error("无法加载补丁文件 " .. path .. ": " .. tostring(err))
  end
  return chunk()
end

local function split_implicit_lines(implicit)
  local lines = {}
  if type(implicit) == "string" and implicit ~= "" then
    for line in implicit:gmatch("[^\n]+") do
      lines[#lines + 1] = line
    end
  end
  return lines
end

local function base_exists(data, id, name)
  if type(data.itemBases) ~= "table" then return true end
  if id and data.itemBases[id] ~= nil then return true end
  if name and data.itemBases[name] ~= nil then return true end
  if type(data.itemBasesByName) == "table" and name and data.itemBasesByName[name] ~= nil then
    return true
  end
  return false
end

local function register_base(data, entry)
  if type(entry) ~= "table" or type(entry.base) ~= "table" then return false end
  local id = entry.id
  local base = entry.base
  local name = base.name
  if type(name) ~= "string" or name == "" then return false end

  local already = base_exists(data, id, name)
  if not already then
    base.id = id or name
    base.implicitLines = base.implicitLines or split_implicit_lines(base.implicit)
    if type(data.itemBasesByName) == "table" then
      -- PoB2 v0.26+/v0.27+：itemBases 以 Metadata ID 为键，itemBasesByName[name] = { base }
      data.itemBases[base.id] = base
      data.itemBasesByName[name] = { base }
    else
      -- PoB2 v0.25.0：itemBases 直接以基底英文名为键
      data.itemBases[name] = base
    end
  end

  -- 幂等补充历史/别名索引（如 Midnight Dagger -> Midnight Dirk, Witchblade -> Hexed Blade）
  local target_by_name = type(data.itemBasesByName) == "table" and data.itemBasesByName[name] or nil
  local target_direct = data.itemBases[name] or (id and data.itemBases[id]) or base
  for _, alias in ipairs(entry.aliases or {}) do
    if type(alias) == "string" and alias ~= "" then
      if type(data.itemBasesByName) == "table" then
        if data.itemBasesByName[alias] == nil and target_by_name ~= nil then
          data.itemBasesByName[alias] = target_by_name
        end
      else
        if data.itemBases[alias] == nil and target_direct ~= nil then
          data.itemBases[alias] = target_direct
        end
      end
      if type(data.renamedBases) == "table" and data.renamedBases[alias] == nil then
        data.renamedBases[alias] = name
      end
    end
  end

  return not already
end

local function process_skill_mod(grantedEffect, mod, statName)
  if type(mod) ~= "table" then return end
  mod.source = grantedEffect.modSource
  if type(mod.value) == "table" and mod.value.mod then
    mod.value.mod.source = "Skill:" .. grantedEffect.id
  end
  for _, tag in ipairs(mod) do
    if type(tag) == "table" and tag.type == "GlobalEffect" then
      grantedEffect.hasGlobalEffect = true
      break
    end
  end
  local ST = _G.SkillType or {}
  local is_buff = ST.Buff and grantedEffect.skillTypes and grantedEffect.skillTypes[ST.Buff]
  if statName and (grantedEffect.support or is_buff) then
    for _, statSet in ipairs(grantedEffect.statSets or {}) do
      if type(statSet.notMinionStat) == "table" then
        for _, notMinionStatName in ipairs(statSet.notMinionStat) do
          if notMinionStatName == statName then
            table.insert(mod, { type = "ActorCondition", actor = "parent", neg = true })
            return
          end
        end
      end
    end
  end
end

local function register_skill(data, skillId, grantedEffect)
  if type(data.skills) ~= "table" or data.skills[skillId] ~= nil then
    return false
  end
  if type(sanitiseText) == "function" and type(grantedEffect.name) == "string" then
    grantedEffect.name = sanitiseText(grantedEffect.name)
  end
  grantedEffect.id = skillId
  grantedEffect.modSource = "Skill:" .. skillId
  grantedEffect.statSets = grantedEffect.statSets or {}

  local parts = { grantedEffect }
  for _, statSet in ipairs(grantedEffect.statSets) do
    parts[#parts + 1] = statSet
  end

  for _, part in ipairs(parts) do
    for _, list in pairs({ part.baseMods, part.qualityMods, part.levelMods }) do
      if type(list) == "table" then
        for _, mod in pairs(list) do
          if type(mod) == "table" then
            if mod.name then
              process_skill_mod(grantedEffect, mod)
            else
              for _, inner in ipairs(mod) do
                process_skill_mod(grantedEffect, inner)
              end
            end
          end
        end
      end
    end
  end

  for _, statSet in ipairs(parts) do
    statSet.statMap = statSet.statMap or {}
    if type(data.skillStatMapMeta) == "table" then
      setmetatable(statSet.statMap, data.skillStatMapMeta)
    end
    statSet.statMap._grantedEffect = grantedEffect
    for statName, map in pairs(statSet.statMap) do
      if statName ~= "_grantedEffect" and type(map) == "table" then
        for _, modOrGroup in ipairs(map) do
          if type(modOrGroup) == "table" then
            if modOrGroup.name then
              process_skill_mod(grantedEffect, modOrGroup, statName)
            else
              for _, inner in ipairs(modOrGroup) do
                process_skill_mod(grantedEffect, inner, statName)
              end
            end
          end
        end
      end
    end
  end

  data.skills[skillId] = grantedEffect
  return true
end

local function register_gem(data, gemId, gem)
  if type(data.gems) ~= "table" or data.gems[gemId] ~= nil then
    return false
  end
  if type(sanitiseText) == "function" and type(gem.name) == "string" then
    gem.name = sanitiseText(gem.name)
  end
  local granted = type(data.skills) == "table" and data.skills[gem.grantedEffectId] or nil
  if type(granted) ~= "table" then
    return false
  end

  gem.id = gemId
  gem.grantedEffect = granted
  if type(data.gemForSkill) == "table" then
    data.gemForSkill[granted] = gemId
  end
  if type(data.gemsByGameId) == "table" and type(gem.gameId) == "string" and type(gem.variantId) == "string" then
    data.gemsByGameId[gem.gameId] = data.gemsByGameId[gem.gameId] or {}
    data.gemsByGameId[gem.gameId][gem.variantId] = gem
  end
  if type(data.gemNameForModSource) == "table" and type(granted.modSource) == "string" then
    data.gemNameForModSource[granted.modSource] = gem.name
  end

  local ST = _G.SkillType or {}
  gem.uniqueTriggered = granted.fromItem and ST.InbuiltTrigger and granted.skillTypes and granted.skillTypes[ST.InbuiltTrigger] or nil

  local baseName = gem.name
  if granted.support and gem.grantedEffectId ~= "SupportBarrage" then
    baseName = baseName .. " Support"
  end
  if not gem.uniqueTriggered and type(data.gemForBaseName) == "table" then
    local lowerBase = baseName:lower()
    if data.gemForBaseName[lowerBase] == nil then
      data.gemForBaseName[lowerBase] = gemId
    end
    if type(gem.baseTypeName) == "string" and gem.baseTypeName ~= baseName then
      local lowerType = gem.baseTypeName:lower()
      if data.gemForBaseName[lowerType] == nil then
        data.gemForBaseName[lowerType] = gemId
      end
    end
  end

  gem.additionalGrantedEffects = {}
  gem.grantedEffectList = { granted }
  local idx = 1
  while gem["additionalGrantedEffectId" .. idx] do
    local extraSkill = data.skills[gem["additionalGrantedEffectId" .. idx]]
    if type(extraSkill) == "table" then
      table.insert(gem.grantedEffectList, extraSkill)
      table.insert(gem.additionalGrantedEffects, extraSkill)
    end
    idx = idx + 1
  end

  gem.naturalMaxLevel = gem.naturalMaxLevel or 20
  data.gems[gemId] = gem
  return true
end

local function unique_exists(list, name)
  if type(list) ~= "table" or type(name) ~= "string" then return false end
  local target = name:lower()
  for _, raw in ipairs(list) do
    if type(raw) == "string" then
      local first_line = raw:match("^%s*([^\r\n]+)")
      if first_line and first_line:gsub("%s+$", ""):lower() == target then
        return true
      end
    end
  end
  return false
end

local function register_uniques(data, uniques_by_cat)
  local added = 0
  if type(data.uniques) ~= "table" or type(uniques_by_cat) ~= "table" then return added end
  for category, entries in pairs(uniques_by_cat) do
    data.uniques[category] = data.uniques[category] or {}
    local list = data.uniques[category]
    for _, entry in ipairs(entries) do
      if type(entry) == "table" and type(entry.name) == "string" and type(entry.raw) == "string" then
        if not unique_exists(list, entry.name) then
          list[#list + 1] = entry.raw
          added = added + 1
        end
      end
    end
  end
  return added
end

local function register_1_0_mod_cache()
  if type(_G.modLib) ~= "table"
    or type(_G.modLib.parseModCache) ~= "table"
    or type(_G.modLib.parseMod) ~= "function"
    or type(_G.modLib.createMod) ~= "function"
  then
    return 0
  end
  local MF = _G.ModFlag or {}
  local bor_fn = _G.OR64 or (_G.bit and _G.bit.bor)
  local proj_flag = MF.Projectile or 0
  local atk_proj_flag = (bor_fn and MF.Attack and MF.Projectile) and bor_fn(MF.Attack, MF.Projectile) or proj_flag

  local entries = {
    { "Projectile Attacks Chain an additional time", atk_proj_flag },
    { "Projectiles Chain an additional time", proj_flag },
    { "Projectiles Chain +1 times", proj_flag },
    { "Projectiles Chain +1 Time", proj_flag },
    { "Projectiles Chain +1 time", proj_flag },
  }
  local added = 0
  for _, item in ipairs(entries) do
    local line, flags = item[1], item[2]
    local existing = _G.modLib.parseMod(line)
    if existing == nil then
      _G.modLib.parseModCache[line] = {
        { _G.modLib.createMod("ChainCountMax", "BASE", 1, "", flags) },
        nil,
      }
      added = added + 1
    end
  end
  return added
end

local function apply_patches(patch_dir)
  local pob_data = _G.data
  if type(pob_data) ~= "table" then
    return {
      version = PATCH_VERSION,
      applied = false,
      reason = "missing_global_data",
    }
  end

  local bases_added = 0
  local skills_added = 0
  local gems_added = 0
  local uniques_added = 0

  local bases = load_patch_module(patch_dir, "bases_1_0.lua")
  for _, entry in ipairs(bases or {}) do
    if register_base(pob_data, entry) then
      bases_added = bases_added + 1
    end
  end

  local skill_pack = load_patch_module(patch_dir, "skills_1_0.lua")
  if type(skill_pack) == "table" then
    for skillId, grantedEffect in pairs(skill_pack.skills or {}) do
      if register_skill(pob_data, skillId, grantedEffect) then
        skills_added = skills_added + 1
      end
    end
    for gemId, gem in pairs(skill_pack.gems or {}) do
      if register_gem(pob_data, gemId, gem) then
        gems_added = gems_added + 1
      end
    end
  end

  local uniques_pack = load_patch_module(patch_dir, "uniques_1_0.lua")
  uniques_added = register_uniques(pob_data, uniques_pack)
  local mods_added = register_1_0_mod_cache()

  return {
    version = PATCH_VERSION,
    applied = true,
    basesAdded = bases_added,
    skillsAdded = skills_added,
    gemsAdded = gems_added,
    uniquesAdded = uniques_added,
    modsAdded = mods_added,
  }
end

return {
  version = PATCH_VERSION,
  apply = apply_patches,
}
