// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import packageJson from "../package.json";

describe("release packaging", () => {
  it("builds Windows, macOS x64/arm64, and Linux x64 packages", () => {
    expect(
      packageJson.build.win.target.map((target) => target.target),
    ).toEqual(["nsis"]);
    expect(packageJson.build.win.target[0]?.arch).toEqual(["x64"]);
    expect(
      packageJson.build.mac.target.map((target) => target.target),
    ).toEqual(["dmg", "zip"]);
    for (const target of packageJson.build.mac.target) {
      expect(target.arch).toEqual(["x64", "arm64"]);
    }
    expect(
      packageJson.build.linux.target.map((target) => target.target),
    ).toEqual(["AppImage", "deb"]);
    for (const target of packageJson.build.linux.target) {
      expect(target.arch).toEqual(["x64"]);
    }
    expect(packageJson.build.nsis).toMatchObject({
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      createStartMenuShortcut: true,
    });
    expect(packageJson.build).not.toHaveProperty("portable");
    expect(packageJson.build.win.artifactName).toBe(
      "Drawic-${version}-Unsigned-Preview-windows-${arch}-setup.${ext}",
    );
    expect(packageJson.build.mac.artifactName).toContain("macos-${arch}");
    expect(packageJson.build.linux.artifactName).toContain("linux-x64");
    expect(packageJson.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("publishes, verifies, and prunes the tagged cross-platform workflow", async () => {
    const workflow = await readFile(".github/workflows/release.yml", "utf8");
    const verifier = await readFile("scripts/verify-release-assets.mjs", "utf8");
    expect(workflow).toContain("--win nsis --x64");
    expect(workflow).not.toContain("--win zip");
    expect(workflow).toContain("--mac dmg zip --x64 --arm64");
    expect(workflow).toContain("--linux AppImage deb --x64");
    expect(workflow).toContain("macos-latest");
    expect(workflow).toContain("path: release/Drawic-*-windows-x64-setup.exe");
    expect(workflow).not.toContain("windows-x64.zip");
    expect(workflow).toContain("/S /currentuser /D=$dir");
    expect(workflow).toContain("$env:DRAWIC_WINDOWS_INSTALL_DIR = $dir");
    expect(workflow).toContain("Uninstall Drawic.exe");
    const smoke = await readFile("scripts/smoke-packaged.mjs", "utf8");
    expect(smoke).toContain("process.env.DRAWIC_WINDOWS_INSTALL_DIR");
    expect(workflow).toContain("node scripts/verify-release-assets.mjs");
    expect(workflow).toContain("node scripts/prune-github-releases.mjs");
    expect(workflow).not.toContain("source-package");
    expect(verifier).toContain("Unsigned-Preview-macos-arm64\\.zip");
    expect(verifier).toContain("Unsigned-Preview-linux-x64\\.AppImage");
  });

  it("requires the installer in place of a Windows ZIP even with the right package count", async () => {
    const directory = await mkdtemp(join(tmpdir(), "drawic-release-"));
    try {
      await mkdir(join(directory, "release"));
      const prefix = `Drawic-${packageJson.version}-Unsigned-Preview-`;
      const installer = prefix + "windows-x64-setup.exe";
      const names = [
        installer,
        prefix + "macos-x64.dmg",
        prefix + "macos-arm64.dmg",
        prefix + "macos-x64.zip",
        prefix + "macos-arm64.zip",
        prefix + "linux-x64.AppImage",
        prefix + "linux-x64.deb",
      ];
      for (const name of names) {
        await writeFile(join(directory, "release", name), `test ${name}`);
      }
      await writeFile(join(directory, "release", "UNSIGNED-RELEASE.txt"), "unsigned");
      const checksums = spawnSync(
        process.execPath,
        [resolve("scripts/generate-checksums.mjs")],
        { cwd: directory, encoding: "utf8" },
      );
      expect(checksums.status, checksums.stderr).toBe(0);
      const verification = spawnSync(
        process.execPath,
        [resolve("scripts/verify-release-assets.mjs")],
        { cwd: directory, encoding: "utf8" },
      );
      expect(verification.status, verification.stderr).toBe(0);
      expect(verification.stdout).toContain("platform packages");
      await rm(join(directory, "release", installer));
      await writeFile(join(directory, "release", prefix + "windows-x64.zip"), "old Windows ZIP");
      spawnSync(process.execPath, [resolve("scripts/generate-checksums.mjs")], {
        cwd: directory,
        encoding: "utf8",
      });
      const rejected = spawnSync(
        process.execPath,
        [resolve("scripts/verify-release-assets.mjs")],
        { cwd: directory, encoding: "utf8" },
      );
      expect(rejected.status).toBe(1);
      expect(rejected.stderr).toContain(
        "Windows x64, macOS x64/arm64, and Linux x64",
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
