import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const azureSettings = {
  endpoint: "POE2_SIGNING_ENDPOINT",
  codeSigningAccountName: "POE2_SIGNING_ACCOUNT",
  certificateProfileName: "POE2_SIGNING_PROFILE",
};

export function windowsSigningOptions(env, requireSignature) {
  const azure = Object.entries(azureSettings).map(([option, key]) => [
    option,
    env[key]?.trim(),
    key,
  ]);
  const useAzure = azure.some(([, value]) => value);
  const thumbprint = env.POE2_SIGNING_CERT_SHA1?.trim();
  const cscLink = env.WIN_CSC_LINK || env.CSC_LINK;
  const publisher = env.POE2_SIGNING_PUBLISHER?.trim();
  const providerCount = [useAzure, thumbprint, cscLink].filter(Boolean).length;
  if (providerCount > 1) throw new Error("Windows signing requires one configured provider.");
  if (!providerCount) {
    if (requireSignature || publisher)
      throw new Error("Windows signing is not configured. See apps/desktop/README.md.");
    return null;
  }
  if (!publisher) throw new Error("Set POE2_SIGNING_PUBLISHER to the certificate publisher name.");

  const builderArgs = ["--config.forceCodeSigning=true"];
  if (useAzure) {
    for (const [option, value, key] of azure) {
      if (!value) throw new Error(`${key} is required for Azure Artifact Signing.`);
      builderArgs.push(`--config.win.azureSignOptions.${option}=${value}`);
    }
    const endpoint = azure[0]?.[1];
    if (!/^https:\/\/[a-z\d-]+\.codesigning\.azure\.net\/?$/i.test(endpoint))
      throw new Error(
        "POE2_SIGNING_ENDPOINT must be the HTTPS Artifact Signing regional endpoint.",
      );
    builderArgs.push(`--config.win.azureSignOptions.publisherName=${publisher}`);
  } else {
    if (thumbprint) {
      if (!/^[a-f\d]{40}$/i.test(thumbprint))
        throw new Error("POE2_SIGNING_CERT_SHA1 must be a 40-character Windows thumbprint.");
      builderArgs.push(`--config.win.signtoolOptions.certificateSha1=${thumbprint}`);
    }
    builderArgs.push(`--config.win.signtoolOptions.publisherName=${publisher}`);
  }
  return { builderArgs, publisher };
}

export function verifiedWindowsChecksum(path, publisher) {
  const script = fileURLToPath(new URL("./verify-windows-signature.ps1", import.meta.url));
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-Path",
      path,
      "-ExpectedPublisher",
      publisher,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], windowsHide: true },
  );
  if (result.error) throw result.error;
  const checksum = result.stdout?.trim();
  if (result.status !== 0 || !/^[a-f\d]{64}$/.test(checksum ?? ""))
    throw new Error(`Authenticode verification failed for ${path}`);
  return checksum;
}
