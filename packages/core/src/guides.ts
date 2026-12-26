/*
 * Short guides for kinds of systems. Each says how such a system works, what goes wrong there, and where its official
 * documentation is. Only the one that fits a server is given to the model, in the rules. A guide holds what a model
 * needs before it can look anything up; the rest it reads in the documentation for the version the server has.
 *
 * Everything in a guide was checked against the maker's own code and documentation for the versions it names.
 */

export interface Guide {
  id: string;
  /** The kind of system, as a person calls it. */
  name: string;
  /** The versions it was written and checked for. */
  versions: string;
  /** The version the server has is newer than those. */
  newer?: boolean;
  text: string;
  /** What to search the web for, and where the official documentation for this version is. */
  look: string;
  docs: string;
}

/** A guide costs room in every request, so it stays about a page. */
export const GUIDE_CHARS = 4_000;

/* ---- TrueNAS ---- */

/** 24.10 was the first whose apps are Docker containers. Those before it need other commands, and CORE is another system. */
const TRUENAS_FIRST = 2410;
const TRUENAS_LAST = 2600;

function trueNas(os: string): Guide | null {
  const m = /^TrueNAS (\d{2})\.(\d{1,2})(?![\d])/.exec(os);
  if (!m) return null;
  const version = `${m[1]}.${m[2]}`;
  const n = Number(m[1]) * 100 + Number(m[2]);
  if (n < TRUENAS_FIRST) return null;
  // In 24.10 the flag that waits for a job takes a value, and how services are restarted changed with 25.10.
  const job = n < 2504 ? "midclt call -j 1" : "midclt call -j";
  const service = n < 2510 ? "midclt call service.restart cifs" : `${job} service.control RESTART cifs`;
  return {
    id: "truenas", name: "TrueNAS", versions: "24.10 to 26.0", ...(n > TRUENAS_LAST ? { newer: true } : {}),
    text: `TrueNAS keeps its settings in its own database and writes the system's files from it. What is changed behind its back is lost at the next restart or update, or breaks it. So changes go through TrueNAS: its web page, or its own command midclt, which needs as_admin.

Never on TrueNAS:
- apt, dpkg or install-dev-tools. Packages are blocked on purpose. What is missing is installed as an app (Apps > Discover Apps, or a custom app from YAML), and its files go into a dataset under /mnt.
- Editing files in /etc, such as smb.conf, exports, fstab or crontab; systemctl enable, disable or restart for its services; useradd or passwd. Shares, services, users, cron jobs and network are set on its web page.
- docker stop, rm, run or compose for its apps, and anything in /mnt/.ix-apps. Looking with docker is fine.
- zpool replace, detach, upgrade, destroy or zfs rollback by hand. Disks are changed on the Storage page.

Apps. Containers are named ix-APP-SERVICE-1, and TrueNAS knows the APP:
- State: midclt call app.query '[]' '{"select": ["name", "state", "upgrade_available", "custom_app"]}'
- Restart: ${job} app.redeploy APP > /dev/null. To stop or start: app.stop, app.start.
- Update: app.upgrade APP for one from the catalog; app.pull_images APP for a custom one.
- Settings and environment: Apps > the app > Edit. Saving starts it anew.
- Check afterwards with app.query that it is RUNNING, then its log. If GleamSuite itself runs there as an app, restarting it ends this chat's answer: say so in why, and do it last.
These wait until they are done. If the time ran out, the job goes on: midclt call core.get_jobs '[]' '{"order_by": ["-id"], "limit": 5, "select": ["method", "state", "error"]}'

Services: midclt call service.query '[]' '{"select": ["service", "state", "enable"]}'. Restart one, here SMB: ${service}. It answers true when it runs.
Shares: midclt call sharing.smb.query, midclt call sharing.nfs.query. Rights of a folder under /mnt are often ACLs: look with midclt call filesystem.getacl PATH, change them under Datasets > Permissions, not with chmod.

Pools: healthy is ONLINE, no READ, WRITE or CKSUM errors, a scrub in the last 35 days or so, under 80 % full. DEGRADED still works but one more failed disk can cost the data: name the disk by its serial number (lsblk -o NAME,SERIAL, smartctl -a), make sure there is a backup, then replace it under Storage. zpool clear only hides the counts. midclt call alert.list tells what TrueNAS itself worries about.
Before a risky change: zfs snapshot POOL/DATASET@before-WHAT, and say how to go back.

Without admin rights: Credentials > Users > the user > Edit, where sudo commands are allowed.`,
    look: `TrueNAS ${version} documentation`,
    docs: `${n <= 2510 ? `https://www.truenas.com/docs/scale/${version}/` : "https://www.truenas.com/docs/"} (system), https://apps.truenas.com (apps), https://api.truenas.com/v${version}/ (midclt methods). forums.truenas.com is only a hint, and much on the web is for CORE or for older versions with Kubernetes.`,
  };
}

const GUIDES: readonly ((os: string) => Guide | null)[] = [trueNas];

/** The guide for a system by the name it goes by, or null when there is none. */
export function guideFor(os: string | null | undefined): Guide | null {
  for (const of of GUIDES) {
    const guide = os ? of(os.trim()) : null;
    if (guide) return guide;
  }
  return null;
}

/** The guides that fit the servers a chat is about, as part of the rules. */
export function guideRules(servers: readonly { name: string; about: { os: string } | null }[], web = false): string[] {
  const by = new Map<string, { guide: Guide; names: string[] }>();
  for (const s of servers) {
    const guide = guideFor(s.about?.os);
    if (!guide) continue;
    const same = by.get(guide.text);
    if (same) same.names.push(s.name);
    else by.set(guide.text, { guide, names: [s.name] });
  }
  return [...by.values()].map(
    ({ guide, names }) =>
      `# Guide: ${guide.name}\nThis is for ${names.map((n) => `"${n}"`).join(", ")}. It goes before what you remember of other Linux systems. It was checked for the versions ${guide.versions}${guide.newer ? ", and this one is newer, so check its commands in the documentation before you use them" : ""}. Words in capitals such as APP stand for what you saw there.\n\n${guide.text}\n${web ? `For all that is not in this guide, read it before you act: search_web "${guide.look}" with the subject, and read_pages.` : "What is not in this guide stands in the official documentation. Say so when it would settle something."} Official: ${guide.docs}`,
  );
}
