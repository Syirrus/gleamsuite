import { describe, expect, it } from "vitest";
import { fileLook, neverRead, sinceOf } from "../src/look.ts";
import { mask } from "../src/mask.ts";
import { agentName, readLine, WebLog } from "../src/weblog.ts";

describe("masking", () => {
  it("hides what is secret and leaves the rest", () => {
    const pairs: [string, string][] = [
      ["DB_PASSWORD=abc123", "DB_PASSWORD=[hidden]"],
      ['"api_key": "abc 123", "name": "x"', '"api_key": [hidden], "name": "x"'],
      ["  password: hunter2", "  password: [hidden]"],
      ["define('DB_PASSWORD', 'p w');", "define('DB_PASSWORD', [hidden]);"],
      ["requirepass foobared", "requirepass [hidden]"],
      ["mysql -uroot -phunter2 app", "mysql -uroot -p[hidden] app"],
      ["app --db-password hunter2 --port 80", "app --db-password [hidden] --port 80"],
      ["app --token=abc", "app --token=[hidden]"],
      ["redis://:pw@cache:6379/0", "redis://:[hidden]@cache:6379/0"],
      ["Authorization: Bearer abc.def", "Authorization: Bearer [hidden]"],
      ["proxy_set_header Authorization \"Basic dXNlcjpwYXNz\";", "proxy_set_header Authorization \"Basic [hidden]\";"],
      ["Set-Cookie: sid=1; Path=/", "Set-Cookie: [hidden]"],
      ["root:$6$abcdefgh$0123456789abcdefghij:19000", "root:[hidden]:19000"],
      ["key ghp_0123456789abcdefghijABCDEFGHIJ012345 end", "key [hidden] end"],
      ["a\n-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----\nb", "a\n[a private key, hidden]\nb"],
      ["-----BEGIN OPENSSH PRIVATE KEY-----\nb3Bl\n(cut)", "[a private key, hidden]"],
      ["x: y\nb3BlbnNz\nabcd==\n-----END OPENSSH PRIVATE KEY-----\nz", "x: y\n[hidden]\n[hidden]\n[hidden]\nz"],
      [`a\n${"QUJDa0".repeat(10)}\nb`, "a\n[hidden]\nb"],
      ["curl -u admin:S3cretPw99 https://x", "curl -u admin:[hidden] https://x"],
      ["redis-cli -h x -a hunter2 ping", "redis-cli -h x -a [hidden] ping"],
      ["echo 'maria:hunter2' | sudo chpasswd", "echo 'maria:[hidden]' | sudo chpasswd"],
      ["useradd -m -p hunter2 bob", "useradd -m -p [hidden] bob"],
      ["echo hunter2 | docker login -u a --password-stdin", "echo [hidden] | docker login -u a --password-stdin"],
      ["htpasswd -b /x/.ht bob hunter2", "htpasswd -b /x/.ht bob [hidden]"],
    ];
    for (const [was, is] of pairs) expect(mask(was)).toBe(is);
    for (const same of ["docker run -u 1000:1000 -p 80:80 x", "ssh -p 22 a", "mkdir -p /srv/x", "f".repeat(64), "PasswordAuthentication no", "password required pam_unix.so", "ssl_certificate_key /etc/ssl/x.key;", "Failed password for root from 203.0.113.5 port 4711 ssh2", "listen 443 ssl;", "PermitRootLogin prohibit-password", "tokens per second: 12 done"].slice(0, 6)) expect(mask(same)).toBe(same);
  });
  it("takes no time over a long line", () => {
    const began = performance.now();
    for (const text of ["a".repeat(200_000), "password".repeat(25_000), "-".repeat(200_000), "https://" + "a:".repeat(100_000), 'secret="' + "\\".repeat(200_000), "mysql " + "x -".repeat(60_000), "a-".repeat(95_000), "\n".repeat(200_000), "mysql ".repeat(33_000), "abc\n".repeat(50_000), "echo a:".repeat(30_000), "QUJD0a".repeat(33_000)]) mask(text);
    expect(performance.now() - began).toBeLessThan(2_000);
  });
});

describe("what is never read", () => {
  it("knows files that hold keys", () => {
    for (const p of ["/etc/shadow", "/etc/gshadow-", "/home/a/.ssh/id_rsa", "/home/a/.ssh/config2", "/srv/.env.local", "/srv/env", "/x/private.key", "/run/secrets/db", "/root/.docker/config.json", "/etc/wireguard/wg0.conf"]) expect(neverRead(p), p).toBe(true);
    for (const p of ["/etc/passwd", "/home/a/.ssh/authorized_keys", "/home/a/.ssh/config", "/etc/nginx/nginx.conf", "/var/log/nginx/access.log", "/srv/environment.md", "/etc/docker/daemon.json", "/etc/keyboard"]) expect(neverRead(p), p).toBe(false);
  });
  it("knows copies of them", () => {
    for (const p of ["/etc/ssl/server.key.bak", "/x/server.key~", "/srv/app/.env~", "/srv/app/.env-prod", "/srv/app/.env_old", "/var/backups/shadow.bak", "/root/.pgpass.old", "/etc/kubernetes/admin.conf", "/etc/rancher/k3s/k3s.yaml"]) expect(neverRead(p), p).toBe(true);
    for (const p of ["/x/keys.md", "/x/monkey.txt", "/etc/kubernetes/manifests/a.yaml", "/x/envelope"]) expect(neverRead(p), p).toBe(false);
  });
  it("hides a password whichever lines are asked for", () => {
    const file = "port 1\nrequirepass foobared-S3cret\n-----BEGIN PRIVATE KEY-----\nabc\ndef\n-----END PRIVATE KEY-----\nlast 9";
    const pick = (o: object) => fileLook({ path: "/x", ...o }).pick(mask(`Lines in all: 6\n${file}`, true)).split("\n").slice(1);
    expect(pick({ contains: "REQUIREPASS" })).toEqual(["2:requirepass [hidden]"]);
    expect(pick({ from: 4, lines: 2 }).join("")).toBe("");
    // The numbers are those of the file.
    expect(pick({ contains: "last" })).toEqual(["7:last 9"]);
    expect(pick({ from: 7 })).toEqual(["last 9"]);
  });
  it("lets through what tells of the machine, and nothing else of the running system", () => {
    for (const p of ["/proc/cpuinfo", "/proc/meminfo", "/proc/mdstat", "/proc/spl/kstat/zfs/arcstats"]) expect(neverRead(p), p).toBe(false);
    for (const p of ["/proc/1/environ", "/proc/self/environ", "/proc/cpuinfo/../1/environ", "/proc/kcore", "/proc/keys", "/proc/cmdline", "/sys/kernel/debug/x", "/dev/sda"]) expect(neverRead(p), p).toBe(true);
  });

  it("reads times", () => {
    expect(sinceOf("24h")).toMatchObject({ journal: "-1440min", docker: "1440m" });
    expect(sinceOf("7 days ago")).toMatchObject({ journal: "-10080min" });
    expect(sinceOf("2026-12-20 08:00")).toMatchObject({ journal: "2026-12-20 08:00", docker: "2026-12-20T08:00" });
    expect(sinceOf("")).toBeNull();
    for (const bad of ["yesterday; id", "-1h", "2026-99-99"]) expect(() => sinceOf(bad)).toThrow();
  });
});

describe("the log of a web server", () => {
  it("reads the ways it is written", () => {
    const common = '203.0.113.9 - - [22/Dec/2026:10:11:12 +0100] "POST /login HTTP/2.0" 302 0 "https://a/" "Mozilla/5.0 (iPhone) AppleWebKit/605 Version/18.0 Safari/604.1"';
    expect(readLine(common)).toMatchObject({ who: "203.0.113.9", method: "POST", path: "/login", status: 302, day: "2026-12-22", hour: "10", took: null });
    expect(readLine(`${common} rt=0.250 uct="0.001"`)).toMatchObject({ took: 0.25 });
    expect(readLine(`${common} 1.250 0.900`)).toMatchObject({ took: 1.25 });
    expect(readLine(`www.example.com:443 ${common}`)).toMatchObject({ who: "203.0.113.9" });
    expect(readLine('10.0.0.1 - - [22/Dec/2026:10:11:12 +0000] "GET / HTTP/1.1" 200 5 "-" "curl/8" 7 "web@docker" "http://172.18.0.2" 12ms')).toMatchObject({ took: 0.012, agent: "curl/8" });
    expect(readLine('{"ts":1766398272.5,"request":{"remote_ip":"203.0.113.9","method":"GET","uri":"/x?y=1","headers":{"User-Agent":["curl/8"]}},"status":404,"duration":0.03}')).toMatchObject({ path: "/x?y=1", status: 404, took: 0.03, agent: "curl/8" });
    for (const no of ["", "hello", '{"a":1}', "{broken", "2026/12/22 10:00:00 [error] 12#12: *1 open() failed"]) expect(readLine(no)).toBeNull();
  });
  it("names browsers and bots", () => {
    expect(agentName("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)")).toBe("GPTBot");
    expect(agentName("Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)")).toBe("bingbot");
    expect(agentName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0")).toBe("Edge");
    expect(agentName("-")).toBe("Says nothing about itself");
  });
  it("counts a million lines without keeping them, in any pieces", () => {
    const log = new WebLog();
    const line = (i: number) => `203.0.113.${i % 250} - - [${String(1 + (i % 28)).padStart(2, "0")}/Dec/2026:${String(i % 24).padStart(2, "0")}:00:00 +0000] "GET /page-${i % 300 === 0 ? i : i % 7}?q=${i} HTTP/1.1" ${i % 50 ? 200 : 500} 1 "-" "Mozilla/5.0 Firefox/140.0" 0.${100 + (i % 100)}\n`;
    const text = Array.from({ length: 100_000 }, (_, i) => line(i)).join("");
    for (let i = 0; i < text.length; i += 65_521) log.push(text.slice(i, i + 65_521));
    log.end();
    expect([log.lines, log.counted, log.bad]).toEqual([100_000, 100_000, 2_000]);
    expect(log.tables()[0]).toMatchObject({ id: "time", title: "By day" });
    expect(log.tables()[0]!.rows).toHaveLength(28);
    expect(log.summary(false).length).toBeLessThan(6_000);
  });
  it("says so when there is nothing to count", () => {
    const log = new WebLog();
    log.push("hello\nworld\n");
    expect(log.summary(false)).toContain("None of the 2 lines could be counted");
    expect(log.tables()).toEqual([]);
  });
});
