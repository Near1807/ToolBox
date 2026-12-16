// v0.53.2: Node's pool of threads (file reads, stat, fingerprints, DNS) gets
// 16 threads instead of 4. It must be set before the pool's first use, so
// this file is the FIRST import of main.ts. The interface no longer needs
// the pool (served from memory); a module reading many files (Sauvegarde:
// its walk and copies, a slow or unplugged disk) leaves room for the rest of
// ToolBox. An explicit value from the environment wins.
process.env.UV_THREADPOOL_SIZE ??= '16';
