// `npm run test:server`: the server type check and every test under tests/, at once. The tests go in as many processes
// as the machine has cores (TEST_SHARDS to choose), each running its share of the files in one process
// (--experimental-test-isolation=none, --test-shard): the modules and the content load once a process, not once a file.
// A test file therefore shares its process with others: it leaves no global state changed behind it. Files given as
// arguments run in place of tests/. Prints the type errors, each failed test and the totals, as TAP's summary has them.
import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'

const files = process.argv.length > 2 ? process.argv.slice(2) : ['tests/**/*.test.ts']
const shards = Number(process.env.TEST_SHARDS) || Math.max(1, Math.floor(availableParallelism() / 2))
const started = performance.now()

function run(args) {
    return new Promise(resolve => {
        const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
        let output = ''
        child.stdout.on('data', data => { output += data })
        child.stderr.on('data', data => { output += data })
        child.on('close', code => resolve({ code, output }))
    })
}

const typecheck = run(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.server.json'])
const results = await Promise.all(Array.from({ length: shards }, (_, index) => run([
    'node_modules/tsx/dist/cli.mjs', '--tsconfig', 'tsconfig.server.json', '--test', '--experimental-test-isolation=none',
    `--test-shard=${index + 1}/${shards}`, '--test-reporter=tap', ...files,
])))
const checked = await typecheck
if (checked.output.trim()) console.log(checked.output.trimEnd())

const totals = { tests: 0, suites: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 }
let failed = checked.code !== 0
for (const { code, output } of results) {
    const lines = output.split(/\r?\n/)
    let counted = false
    for (const line of lines) {
        const total = /^# (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/.exec(line)
        if (total) { totals[total[1]] += Number(total[2]); counted = true }
    }
    // A failed test: its line and its YAML block, to the block's end.
    for (let index = 0; index < lines.length; index++) {
        if (!/^\s*not ok /.test(lines[index])) continue
        const indent = /^\s*/.exec(lines[index])[0]
        let end = index + 1
        while (end < lines.length && lines[end] !== `${indent}  ...`) end++
        console.log(lines.slice(index, end + 1).join('\n'))
        index = end
    }
    if (code !== 0) {
        failed = true
        // A process that ended without its summary: what it said last.
        if (!counted) console.log(lines.slice(-40).join('\n'))
    }
}
for (const [name, count] of Object.entries(totals)) console.log(`# ${name} ${count}`)
console.log(`# duration_ms ${(performance.now() - started).toFixed(0)}`)
process.exitCode = failed ? 1 : 0
