// WeGame 国服角色快照导出书签（零 Cookie / 零 Token）。
// 用法：登录 https://www.wegame.com.cn 的《流放之路 2》角色详情页后，在本页同源执行本脚本（书签或 DevTools Console 粘贴）。
// 安全铁律：脚本绝不读取 document.cookie 或 localStorage/sessionStorage 登录凭据，也不发送 Authorization 头；
// 仅复用当前页面已登录的同源会话，两段式调用 WeGame 官方 Get* 只读接口，并在导出前彻底剔除账号标识字段。
(() => {
  "use strict";

  const SNAPSHOT_SCHEMA = "wegame_poe2_profile_snapshot_v1";
  const API_PREFIX = "/api/v1/wegame.pallas.poe2.Profile";
  const FROM_SRC = "poe2_helper";
  const DETAIL_ENDPOINTS = {
    panelAttr: `${API_PREFIX}/GetPanelAttr`,
    equipments: `${API_PREFIX}/GetEquipments`,
    talentTree: `${API_PREFIX}/GetTalentTree`,
    jewels: `${API_PREFIX}/GetJewels`,
    skills: `${API_PREFIX}/GetSkills`,
    skillsDps: `${API_PREFIX}/GetSkillsDps`,
  };

  function resolveShareCode() {
    const fromUrl = /[?&#](?:share_code|shareCode)=([^&#]+)/.exec(window.location.href);
    if (fromUrl && fromUrl[1]) return decodeURIComponent(fromUrl[1]);
    const answer = window.prompt(
      "未在当前 URL 中发现 share_code，请粘贴该角色的 WeGame share_code（仅用于本次只读查询）：",
    );
    return answer ? answer.trim() : "";
  }

  async function postJson(url, body, label) {
    const response = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json;charset=UTF-8",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${label} HTTP ${response.status}`);
    const payload = await response.json();
    const code = payload && payload.result ? payload.result.error_code : undefined;
    if (typeof code === "number" && code !== 0) {
      throw new Error(`${label} error_code=${code} ${payload.result.error_message || ""}`.trim());
    }
    return payload;
  }

  function sanitizeRoleInfo(section) {
    const clone = JSON.parse(JSON.stringify(section));
    if (clone && typeof clone === "object") {
      clone.nick_name = "";
      delete clone.share_code;
      const role = clone.role;
      if (role && typeof role === "object") {
        delete role.openid;
        delete role.account_name;
        delete role.role_id;
        delete role.last_login_time;
      }
    }
    return clone;
  }

  function buildFileName(snapshot) {
    const role = snapshot.roleInfo && snapshot.roleInfo.role ? snapshot.roleInfo.role : {};
    const name = String(role.name || "wegame_role").replace(/[\\/:*?"<>|\s]+/g, "_");
    const level = role.level === undefined || role.level === null ? "unknown" : role.level;
    return `wegame_poe2_${name}_lv${level}.json`;
  }

  function downloadOrCopy(json, fileName) {
    try {
      const blob = new Blob([json], { type: "application/json" });
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(blob);
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 10_000);
      return Promise.resolve("downloaded");
    } catch (error) {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        return navigator.clipboard.writeText(json).then(() => "copied");
      }
      return Promise.reject(error);
    }
  }

  (async () => {
    try {
      const shareCode = resolveShareCode();
      if (!shareCode) {
        window.alert("已取消：未提供 share_code。");
        return;
      }

      // 第一步：先通过 GetRoleInfo 获取当前角色上下文（仅在内存中传递，导出前剥离）
      const roleInfoRaw = await postJson(
        `${API_PREFIX}/GetRoleInfo`,
        { area: 0, from_src: FROM_SRC, share_code: shareCode },
        "roleInfo",
      );
      const role = roleInfoRaw && roleInfoRaw.role ? roleInfoRaw.role : {};
      const detailBody = {
        area: typeof role.area === "number" ? role.area : 0,
        from_src: FROM_SRC,
        openid: role.openid || "",
        role_id: role.role_id || "",
        share_code: shareCode,
      };

      // 第二步：并行拉取面板、装备、天赋、珠宝、技能与官方 DPS
      const names = Object.keys(DETAIL_ENDPOINTS);
      const settled = await Promise.allSettled(
        names.map((name) => postJson(DETAIL_ENDPOINTS[name], detailBody, name)),
      );
      const sections = { roleInfo: sanitizeRoleInfo(roleInfoRaw) };
      const failures = [];
      settled.forEach((entry, index) => {
        const name = names[index];
        if (entry.status === "fulfilled") {
          sections[name] = entry.value;
        } else {
          failures.push(
            `${name}: ${entry.reason instanceof Error ? entry.reason.message : entry.reason}`,
          );
        }
      });

      const snapshot = {
        schema: SNAPSHOT_SCHEMA,
        capturedAt: new Date().toISOString(),
        realm: "cn",
        sanitized: true,
        roleInfo: sections.roleInfo || null,
        panelAttr: sections.panelAttr || null,
        equipments: sections.equipments || null,
        talentTree: sections.talentTree || null,
        jewels: sections.jewels || null,
        skills: sections.skills || null,
        skillsDps: sections.skillsDps || null,
      };
      const fileName = buildFileName(snapshot);
      const mode = await downloadOrCopy(JSON.stringify(snapshot, null, 2), fileName);
      const warning =
        failures.length > 0 ? `\n\n以下接口缺失（快照仍可导入）：\n${failures.join("\n")}` : "";
      window.alert(
        mode === "downloaded"
          ? `已导出 ${fileName}，可直接执行：poe2 build import --wegame-file <路径> --json${warning}`
          : `已复制快照 JSON 到剪贴板，请粘贴保存为 ${fileName} 后导入。${warning}`,
      );
    } catch (error) {
      window.alert(`导出失败：${error instanceof Error ? error.message : String(error)}`);
    }
  })();
})();
