import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { execSync } from "node:child_process";
import type { InstallOptions } from "types/open-next";

import logger from "../logger.js";

/**
 * Installs the configured packages into `outputDir/node_modules`.
 *
 * The packages are installed in a temp directory for the target os/cpu/libc and then copied over.
 * Failures do not throw: they are logged as errors, the bundle is then missing the dependencies.
 *
 * @param outputDir Directory of the function bundle to install the dependencies into.
 * @param installOptions Install options, nothing is installed when `undefined`.
 */
export function installDependencies(
  outputDir: string,
  installOptions?: InstallOptions,
) {
  if (!installOptions) {
    return;
  }
  const name = path.basename(outputDir);
  try {
    // First we create a tempDir
    const tempInstallDir = fs.mkdtempSync(
      path.join(os.tmpdir(), `open-next-install-${name}`),
    );
    logger.info(`Installing dependencies for ${name}...`);
    if (installOptions.nodeVersion) {
      logger.warn(
        "install.nodeVersion is deprecated and ignored (npm no longer supports --target)",
      );
    }
    // We then need to run install in the tempDir
    // We don't install in the output dir directly because it could contain a package.json, and npm would then try to reinstall not complete deps from tracing the files
    // npm filters platform-specific optional dependencies (e.g. sharp's @img/* packages) by --cpu; npm 12 rejects (npm 11 warns) both --arch and --target
    const cpuOption = installOptions.arch ? `--cpu=${installOptions.arch}` : "";
    const libcOption = installOptions.libc
      ? `--libc=${installOptions.libc}`
      : "";
    const osOption = `--os=${installOptions.os ?? "linux"}`;

    const additionalArgs = installOptions.additionalArgs ?? "";
    const installCommand = `npm install ${osOption} ${cpuOption} ${libcOption} ${additionalArgs} ${installOptions.packages.join(" ")}`;
    execSync(installCommand, {
      stdio: "pipe",
      cwd: tempInstallDir,
      env: {
        ...process.env,
        SHARP_IGNORE_GLOBAL_LIBVIPS: "1",
      },
    });

    // Copy the node_modules to the outputDir
    fs.cpSync(
      path.join(tempInstallDir, "node_modules"),
      path.join(outputDir, "node_modules"),
      { recursive: true, force: true, dereference: true },
    );

    // https://github.com/nodejs/node/issues/59168
    // This is a workaround for all Node versions. It seems to be an issue continue to affect new versions aswell.
    // Therefor I think the most logical solution is to always run this workaround instead of trying to figure out which versions are affected.
    const tempBinDir = path.join(tempInstallDir, "node_modules", ".bin");
    const outputBinDir = path.join(outputDir, "node_modules", ".bin");

    for (const fileName of fs.readdirSync(tempBinDir)) {
      const symlinkPath = path.join(tempBinDir, fileName);
      const stat = fs.lstatSync(symlinkPath);

      if (stat.isSymbolicLink()) {
        const linkTarget = fs.readlinkSync(symlinkPath);
        const realFilePath = path.resolve(tempBinDir, linkTarget);

        const outputFilePath = path.join(outputBinDir, fileName);

        if (fs.existsSync(outputFilePath)) {
          fs.unlinkSync(outputFilePath);
        }

        fs.copyFileSync(realFilePath, outputFilePath);
        fs.chmodSync(outputFilePath, "755");
        logger.debug(`Replaced symlink ${fileName} with actual file`);
      }
    }
    // End of Node Workaround

    // Cleanup tempDir
    fs.rmSync(tempInstallDir, { recursive: true, force: true });
    logger.info(`Dependencies installed for ${name}`);
  } catch (e: any) {
    logger.error(e.toString());
    logger.error(
      `Could not install ${installOptions.packages.join(", ")} for ${name}, the function may fail at runtime`,
    );
  }
}
