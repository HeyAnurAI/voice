/**
 * Fetches what talk-over.ts plays to the rule: six meetings of the AMI Meeting Corpus
 * (groups.inf.ed.ac.uk/ami, CC BY 4.0), each speaker's own headset recording, and the corpus's
 * manual annotations, of which only these meetings' dialogue acts and words are unpacked. 850 MB
 * of recordings and a 22 MB archive, each checked against the hash here.
 *
 *   node scripts/talk-over/fetch.ts [<folder>]
 *
 * The folder is `ami-talk-over` in the models folder (`VOICE_DIR`, or the shared one) when left
 * out. Needs `unzip`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { defaultVoiceDir } from "../../src/node/engine.ts";
import { fetchTo } from "../../src/node/fetch-to.ts";

/**
 * The first meeting of six series, two from each site that recorded (Edinburgh, Idiap, TNO):
 * picked by a fixed seed on 2027-01-01 from the series that have dialogue acts, before any was
 * heard. Four speakers each, none in two of them.
 */
export const MEETINGS = ["ES2007a", "ES2011a", "IS1003a", "IS1006a", "TS3010a", "TS3011a"];

const FROM = "https://groups.inf.ed.ac.uk/ami";
const ANNOTATIONS = {
  name: "ami_public_manual_1.6.2.zip",
  sha256: "b56e5babb2496b8795deeeda7e71178d7fbc9963f94276cf2a3f4b56ebbc9f9d",
};
/** Each headset recording's SHA-256, as fetched on 2027-01-01. */
const RECORDINGS: Record<string, string> = {
  "ES2007a.Headset-0.wav": "869ffbca7c16ea0e8093388aaed0383d03480deddb0a1cdf4f9bb081bc4cfa61",
  "ES2007a.Headset-1.wav": "45dc35f3e94221d997c9776bdbce2501e213d9ace3d34d4e51e51d063efbf29c",
  "ES2007a.Headset-2.wav": "da1b9f47ccc0622da6997774b9d7866c6a49db68b5a18c3d7683a68522eb4338",
  "ES2007a.Headset-3.wav": "7458b71dfef216c424de76cc002a5aa744a65c1a0f947759a5d23f2f9fd3684b",
  "ES2011a.Headset-0.wav": "4950ebec42f08e3caaf8d038d9da9ceeda89ececb6dbc7f0f3bd25802e919fe9",
  "ES2011a.Headset-1.wav": "b3ccaeb285790058bb9ed598d56f61ff287c35ea4285d18701df227e20358fd1",
  "ES2011a.Headset-2.wav": "dcc7ad08eda75713281312a17f79cde2bc29fa169746a0b4e402a05f92ccdc78",
  "ES2011a.Headset-3.wav": "d95da41b5557f52aa985145a5aa446a85396c5cfd40f4464a1bdf6f580678066",
  "IS1003a.Headset-0.wav": "5a633e76470335e5e7d830980f00269f1dee28ceecf38a07257b1b7c1e5bd8d6",
  "IS1003a.Headset-1.wav": "4f94700ba742144744f793444cd0908f56f6d569a40098b22f6eeeed9584b7c8",
  "IS1003a.Headset-2.wav": "c9a2df4e91b92ee457bbc26222b91ee55946a764c09421d13642bc2a50eb6a08",
  "IS1003a.Headset-3.wav": "f9e62fd70eaec13016096d89c1e383ca5a25047930b1916b1cfdfc6124c5bb41",
  "IS1006a.Headset-0.wav": "fe9a82406b9d2b4557fd0b97203bae326ae5048798161b90d407a40f2233c9a7",
  "IS1006a.Headset-1.wav": "23d9eb3195ba5beb1b94151e488cbda4fde5afbd12589526610eebcebbbb60fd",
  "IS1006a.Headset-2.wav": "421f571dc57217958fe32c525bcfe3a951d894df6790958eeaf3f16d0d7bd3e4",
  "IS1006a.Headset-3.wav": "41e53d029f2a3dfcccfa474a71c3a112b021eecf4d28cb55d9f7a66b3fd14181",
  "TS3010a.Headset-0.wav": "b018ad897b5d520e297f2d651dc51217812e2c61a7073b9cff4f498760f49106",
  "TS3010a.Headset-1.wav": "6a167f7323593640610a5d66c75421704bd1b44af5b274fb401fde690f115e92",
  "TS3010a.Headset-2.wav": "6ff9293a2db53d9d085e49fa48cc8a054b4ec2f4a432a3068d237c96953d0906",
  "TS3010a.Headset-3.wav": "ca94496be1111667534560da9f0d655dac72857bffd0e03af0d6f97329d7516f",
  "TS3011a.Headset-0.wav": "f46b3f9fb8e4945e50fa46bc7ae29a3601d624c8d7f652af7725d900aefd8493",
  "TS3011a.Headset-1.wav": "571fc866431214485efe3fa8600b27a8b6565333b7b6840faa0334de253f65c6",
  "TS3011a.Headset-2.wav": "b98b3df2c1dfa4896b5c64a14cf50717adde9c783e549baaf241639f56720874",
  "TS3011a.Headset-3.wav": "5bede2309af325c143016e3e1734063b44999d3555aeed1dbf6e127aa9b4328d",
};

/** Where the meetings are kept when no folder is named. */
export const defaultAmiDir = () =>
  path.join(process.env.VOICE_DIR ?? defaultVoiceDir(), "ami-talk-over");

export async function fetchAmi(folder: string): Promise<void> {
  mkdirSync(path.join(folder, "audio"), { recursive: true });
  for (const [name, sha256] of Object.entries(RECORDINGS)) {
    const file = path.join(folder, "audio", name);
    if (existsSync(file)) continue;
    process.stderr.write(`Fetching ${name}\n`);
    const meeting = name.split(".")[0] ?? "";
    await fetchTo(`${FROM}/AMICorpusMirror/amicorpus/${meeting}/audio/${name}`, file, sha256);
  }
  const archive = path.join(folder, ANNOTATIONS.name);
  process.stderr.write(`Fetching ${ANNOTATIONS.name}\n`);
  await fetchTo(`${FROM}/AMICorpusAnnotations/${ANNOTATIONS.name}`, archive, ANNOTATIONS.sha256);
  execFileSync("unzip", [
    ...["-o", "-q", archive, "LICENCE.txt", "ontologies/da-types.xml"],
    "corpusResources/meetings.xml",
    ...MEETINGS.flatMap((m) => [`dialogueActs/${m}.*`, `words/${m}.*`]),
    ...["-d", path.join(folder, "annotations")],
  ]);
  rmSync(archive);
  console.log(`${String(MEETINGS.length)} meetings in ${folder}.`);
}

if (import.meta.url === `file://${process.argv[1] ?? ""}`) {
  const into = process.argv[2] ?? defaultAmiDir();
  if (existsSync(path.join(into, "annotations", "ontologies", "da-types.xml")))
    console.log(`The meetings are in ${into} already: remove its annotations to fetch them again.`);
  else await fetchAmi(into);
}
