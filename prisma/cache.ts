import { loadArchive } from "./dataset.js";

// Cache only the verified catalogue archive in the build. No database writes at build time.
await loadArchive();
console.log("Twiggy v1 dataset verified.");
