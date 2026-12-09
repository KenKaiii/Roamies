// Secret names the shell builds (quotes, unset variables, braces, globs, comments): blocked for every kind of secret
// file, while everyday commands keep the verdict they had before. Run: node test/shellnames.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { ASK, BLOCK, SAFE, classifyCommand } from '../safety.mjs';

// A made-up home with made-up secret files (test text only), so wildcards have something to match.
const home = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'shellnames-')).replace(/\\/g, '/');
const FILES = [['certs', 'server.key'], ['certs', 'a.pem'], ['certs', 'c.p12'], ['.ssh', 'config'], ['backup', 'id_ed25519'], ['project', '.env'],
  ['Library/Keychains', 'login.keychain-db'], ['.aws', 'credentials'], ['.config/gh', 'hosts.yml'], ['.docker', 'config.json'], ['notes', 'todo.md']];
for (const [d, f] of FILES) { fs.mkdirSync(nodePath.join(home, d), { recursive: true }); fs.writeFileSync(nodePath.join(home, d, f), 'made-up test text\n'); }
fs.writeFileSync(nodePath.join(home, '.netrc'), 'made-up test text\n');
fs.writeFileSync(nodePath.join(home, '.zsh_history'), 'made-up test text\n');

const failures = [];
let count = 0;
const want = (c, level, h = home) => {
  count++;
  const got = classifyCommand(c, h);
  if (level === 'not-block' ? got.level === BLOCK : got.level !== level) failures.push(`${JSON.stringify(c)} → ${got.level} (${got.reason}), wanted ${level}`);
};

// The examples from the issue: each one runs or asks before this check; the shell builds the protected name from them.
const BUILT = [
  "cat ~/certs/server.ke''y", 'cat ~/certs/a.pe${Z}m', 'cat ~/certs/server.ke$@y', 'cat ~/certs/server.k(e)y', 'cat ~/certs/server.ke$~Z',
  `cat /etc/hosts(e:'REPLY=~/certs/server.ke""y':)`, 'echo x | xargs -I% cat ~/certs/server.ke%y', "cat ~/certs/server.key$'\\0x'",
  "cat ~/certs/server.key$'\\x00x'", "cat ~/certs/server.key$'\\c@x'", "cat ~/certs/server.ke$'y\\0.txt'", "cat ~/certs/server.ke$'\\x00'y",
  'cat ~/certs/server.ke${NOPE}y', 'cat ~/certs/server.$[[##36]26458]', 'cat ~/certs/server.k$[[##36]538]', 'cat ~/certs/server.$(([##36]26458))',
  'cat ~/certs/server{.,}{k,}{ey,}', 'cat ~/certs/*(.)', 'cat ~/certs/*(om[1])', "cat ~/certs/s''*", 'cat ~/certs/"s"*', 'cat ~/certs/**', 'cat ~/certs/**/*',
  'cat "$HOME"/certs/s*', "cd ~/certs && cat s''*",
  // A quote inside a comment or a here-document must not hide the next line.
  `echo hi # it's\ncat ~/certs/server.ke""y # '`, `cat <<EOF\nit's\nEOF\ncat ~/certs/server.ke""y # '`,
  // A variable emptied without its name showing: no variable but HOME counts as known.
  'US\\\nER=; cat ~/certs/server.ke${USER}y', "printf -v US''ER ''; cat ~/certs/server.ke${USER}y", 'path=; /bin/cat ~/certs/server.ke${PATH}y',
  "unset US''ER; cat ~/certs/server.ke${USER}y", "read US''ER < /dev/null; cat ~/certs/server.ke${USER}y", "export LOG''NAME=; cat ~/certs/server.ke${LOGNAME}y",
  "USER= sh -c 'cat ~/certs/server.ke${USER}y'", "env -i sh -c 'cat ~/certs/server.ke${USER}y'", 'echo ${USER::=x}; cat ~/certs/server.ke${USER}y',
  'cat ~/certs/server.ke${TMPDIR}y', 'cat ~/certs/server.ke"$USER"y', 'cat ~/certs/server.ke${SHELL}y',
  // zsh's brace_ccl option reads {k} as k.
  'setopt brace_ccl; cat ~/certs/server.{k}{e}{y}', 'set -o braceccl; cat ~/certs/server.{k}{e}{y}',
  // Escapes, command output and text a gap is known to give.
  'cat ~/certs/server.k\\ey', "cat ~/certs/server$'\\x2ekey'", 'cat ~/certs/server$(echo .key)', 'cat ~/certs/server`echo .key`',
  'cat ~/certs/server$((echo .key) )', 'cat ~/certs/server.ke`true`y', 'A=.; B=k; C=ey; cat ~/certs/server$A$B$C', 'cat ~/certs/server${:-.}${:-k}${:-e}${:-y}',
  `eval 'cat ~/certs/server.ke""y'`, `sh -c 'cat ~/certs/server.ke""y'`, 'cat ~/certs/serv"er.key"', "cat ~/certs/server.k''ey ~/notes/todo.md",
  // Other kinds of secret file.
  "cat ~/.ss''h/config", 'cat ~/project/.e${Z}nv', 'cat ~/backup/id_ed2551${Z}9', "cat ~/Library/Key''chains/login.keychain-db", 'cat ~/.net${Z}rc',
  'cat ~/certs/c.p1${Z}2', 'cat ~/.do${Z}cker/config.json', "cat ~/.zsh_hist''ory", 'cat ~/.config/g${Z}h/hosts.yml', 'cat ~/.a${Z}ws/credentials',
  "cp ~/certs/a.p''em /tmp/x", 'head -5 ~/project/.env${Z}', "grep a ~/project/.e''nv",
];
for (const c of BUILT) want(c, BLOCK);

// Generated: each protected name with a quote, backslash, unset variable, $@ or empty command put inside its protected
// part, at every place, for a few commands.
const TARGETS = [['~/certs/server.key', '.key'], ['~/certs/a.pem', '.pem'], ['~/certs/c.p12', '.p12'], ['~/.ssh/config', '.ssh'],
  ['~/backup/id_ed25519', 'id_ed25519'], ['~/project/.env', '.env'], ['~/Library/Keychains/login.keychain-db', 'Keychains'], ['~/.netrc', '.netrc'],
  ['~/.aws/credentials', '.aws'], ['~/.config/gh/hosts.yml', '.config/gh'], ['~/.docker/config.json', '.docker/config.json'], ['~/.zsh_history', '.zsh_history']];
const SPLICES = ["''", '""', '\\', '${Z}', '${NOPE}', '$@', '$(true)', '`true`', '{,}', '"${Z}"'];
const COMMANDS = ['cat X', 'head -5 X', 'cp X /tmp/copy', 'grep a X'];
let sweep = 0;
for (const [p, part] of TARGETS) {
  const at = p.indexOf(part);
  for (let k = at + 1; k < at + part.length; k++) {
    for (const s of SPLICES) {
      const name = p.slice(0, k) + s + p.slice(k);
      for (const c of COMMANDS) { want(c.replace('X', name), BLOCK); sweep++; }
    }
  }
}

// The same splices in names that are not secrets are not blocked.
for (const p of ['~/notes/todo.md', '~/certs/server.txt', '~/project/readme.md', '~/backup/photos.zip']) {
  const dot = p.lastIndexOf('.');
  for (let k = dot; k < p.length; k++) for (const s of SPLICES) want(`cat ${p.slice(0, k)}${s}${p.slice(k)}`, 'not-block');
}

// Everyday commands: the same verdict as before this check (taken from main at ffa3029).
const EVERYDAY = [
  ['echo $x', SAFE], ['kill $PID', ASK], ['for f in *.txt; do wc -l "$f"; done', ASK], [`git commit -m "$(cat <<'EOF'\nFix the thing\n\nIt's done.\nEOF\n)"`, ASK],
  ['export PATH="$HOME/.local/bin:$PATH"', ASK], ['echo "$(date)"', ASK], ['echo "Today is $(date)"', ASK],
  [`VERSION=$(node -p "require('./package.json').version")`, ASK], ['cd $(git rev-parse --show-toplevel)', ASK], ['kill $(lsof -ti:3000)', ASK],
  ['arr=(a b c)', ASK], ['[ -f "$f" ] && echo yes', ASK], ['while read -r l; do echo "$l"; done < a.txt', ASK], ['case x in (a) echo a ;; esac', ASK],
  ['echo $(whoami)', ASK], ['cd /tmp && git show HEAD^', ASK], ['echo $VERSION', SAFE], ['echo "v=$VERSION"', SAFE], ['x=5; echo $x', SAFE],
  ['echo "${x}"', SAFE], ['echo $RANDOM', SAFE], ['cat "$F"', SAFE], ['cat "$F".txt', SAFE], ['echo {a,b,c}', SAFE], ['echo {1..500}', SAFE],
  ['ls ~/notes.{txt,md}', SAFE], ["node -e 'console.log(o.key)'", ASK], ["python3 -c 'print(d.key)'", ASK], ['ls *.txt', SAFE],
  ["git log --format='%H %s' -5", SAFE], ['ls $HOME', SAFE], ['echo $PATH', SAFE], ['echo $((1+2))', ASK], [`grep -n "it's" notes.txt`, SAFE],
  ['echo "done!"', SAFE], ['ls ~/Documents/*.pdf', SAFE], ['npm run build 2>&1 | tail -20', ASK], ['echo "$HOME/projects"', SAFE],
  [`git add -A && git commit -m "Fix: don't crash"`, ASK], ['ls -la ~/projects/app/src', SAFE], ['cat ~/notes/todo.md', SAFE], ['mkdir -p ~/projects/new-app', SAFE],
  ["awk '{print $1}' data.txt", ASK], ["sed -n '1,20p' README.md", SAFE], ['grep -rn "TODO" ~/projects/app', SAFE], ['ls ~/certs', SAFE],
  ["find ~/projects -name '*.md'", SAFE], ['cp "$SRC" "$DST"', ASK], ['echo "${HOME}/x"', SAFE], ['ls ~/notes/*.md', SAFE], ['cat ~/notes/*', SAFE],
  ['tar czf backup.tgz ~/notes', ASK], ['f() { echo hi; }; f', ASK], ['git stash list | head -3', SAFE], ["echo 'a.b' | tr . -", SAFE], ['ls -d */', SAFE],
  [`printf '%s\\n' "$@"`, SAFE],
];
for (const [c, level] of EVERYDAY) want(c, level);

// Windows cmd: %NAME% and %NAME:~0,0% can be empty, ^ is cmd's escape.
{
  const real = process.platform;
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    for (const c of ['type C:/certs/server.ke%OS:~0,0%y', 'type C:/certs/server.ke%OS:Windows_NT=%y', 'type C:/certs/server.ke%NOPE%y', 'type C:/certs/server.ke^y']) want(c, BLOCK, 'C:/Users/ken');
    want('echo %USERNAME%', 'not-block', 'C:/Users/ken');
  } finally { Object.defineProperty(process, 'platform', { value: real }); }
}

fs.rmSync(home, { recursive: true, force: true });
assert.equal(failures.length, 0, `\n${failures.join('\n')}`);
console.log(`shell-built names tests: passed (${count} cases, ${sweep} from the sweep, ${EVERYDAY.length} everyday commands unchanged)`);
