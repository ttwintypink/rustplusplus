/*
    MF CLNX - graceful shutdown.

    Modules register cleanup steps with an order (lower runs first). On SIGTERM/SIGINT
    every step is awaited in order (each with its own timeout) and only then the process
    exits, so pending state is written to disk/DB and connections are closed cleanly.
*/

const steps = [];
let installed = false;
let running = null;

const STEP_TIMEOUT_MS = 4000;
const TOTAL_TIMEOUT_MS = 9000;

function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms).unref())]);
}

async function run(reason) {
    if (running) return running;
    running = (async () => {
        console.log(`[shutdown] ${reason}: running ${steps.length} step(s)`);
        const ordered = steps.slice().sort((a, b) => a.order - b.order);
        for (const step of ordered) {
            try {
                await withTimeout(Promise.resolve().then(step.fn), STEP_TIMEOUT_MS);
            }
            catch (e) {
                console.log(`[shutdown] step "${step.name}" failed: ${e}`);
            }
        }
        console.log('[shutdown] done');
    })();
    return running;
}

function install() {
    if (installed) return;
    installed = true;
    const handler = (signal) => {
        const killer = setTimeout(() => process.exit(0), TOTAL_TIMEOUT_MS);
        killer.unref();
        run(signal).finally(() => process.exit(0));
    };
    process.once('SIGTERM', () => handler('SIGTERM'));
    process.once('SIGINT', () => handler('SIGINT'));
}

module.exports = {
    /* order: 10 = stop accepting requests, 50 = disconnect services, 90 = flush state, 100 = close DB */
    register: function (name, fn, order = 50) {
        steps.push({ name, fn, order });
        install();
    },
    run: run,
    isShuttingDown: () => running !== null
};
