// Removes the build output of the package it runs in, so that deleted sources never get published.
import { rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
