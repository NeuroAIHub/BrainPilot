import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";

export interface MessageAcceptance {
  accepted: boolean;
  runId?: string;
  queued?: boolean;
  duplicate?: true;
  delivery?: "steer" | "followUp";
  reason?: "message_id_conflict" | "message_delivery_unknown" | "task_changed" | "queue_rejected";
}

type Send = () => Promise<MessageAcceptance>;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const unknownDelivery = (): MessageAcceptance => ({ accepted: false, reason: "message_delivery_unknown" });
const conflict = (): MessageAcceptance => ({ accepted: false, reason: "message_id_conflict" });
const replay = (result: MessageAcceptance): MessageAcceptance =>
  result.accepted ? { ...result, duplicate: true } : result;

/**
 * One instance per loaded session. Reserve before the first side effect. An
 * empty/torn reservation means "do not resubmit", never "not received".
 * Receipts attest to acceptance only, not a successful model response.
 */
export class MessageReceipts {
  private readonly live = new Map<string, { fingerprint: string; result: Promise<MessageAcceptance> }>();
  private readonly generation = randomUUID();
  // Serialize acceptance only, never the model turn. Two simultaneous new
  // messages must not both observe the same idle agent before either starts.
  private accepting: Promise<void> = Promise.resolve();

  constructor(private readonly directory?: string) {}

  // A queued receipt becomes uncertain if its run ended before consumption.
  // Other generations already treat all queued receipts as uncertain.
  private readonly undelivered = new Set<string>();

  markUndelivered(uuid: string): void {
    this.undelivered.add(digest(JSON.stringify(uuid)));
  }

  async accept(uuid: string, agent: string, content: string, send: Send, adjustmentRunId?: string): Promise<MessageAcceptance> {
    const key = digest(JSON.stringify(uuid));
    const fingerprint = digest(JSON.stringify(adjustmentRunId === undefined
      ? [agent, content] : [agent, content, "steer", adjustmentRunId]));
    const checked = (receipt: MessageAcceptance) =>
      receipt.queued && this.undelivered.has(key) ? unknownDelivery() : receipt;
    const prior = this.live.get(key);
    if (prior) return prior.fingerprint === fingerprint ? checked(replay(await prior.result)) : conflict();

    const result = this.accepting.then(() => this.directory
      ? this.persist(this.directory, key, fingerprint, send)
      : send());
    this.accepting = result.then(() => {}, () => {});
    this.live.set(key, { fingerprint, result });
    try {
      const receipt = await result;
      if (this.directory || (!receipt.accepted && receipt.reason !== "message_delivery_unknown")) this.live.delete(key);
      return checked(receipt);
    } catch (error) {
      // In-memory sessions have no on-disk reservation to guard a retry.
      if (this.directory) this.live.delete(key);
      else this.live.set(key, { fingerprint, result: Promise.resolve(unknownDelivery()) });
      throw error;
    }
  }

  private async persist(dir: string, key: string, fingerprint: string, send: Send): Promise<MessageAcceptance> {
    const path = join(dir, key + ".json");
    try {
      await mkdir(dir, { mode: 0o700 }).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "EEXIST") throw e;
      });
      if (!(await lstat(dir)).isDirectory()) return unknownDelivery();
      const claim = await open(path, "wx", 0o600).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "EEXIST") throw e;
        return null;
      });
      if (!claim) {
        const st = await lstat(path);
        if (!st.isFile() || st.nlink !== 1 || st.size > 1024) return unknownDelivery();
        const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        try {
          const saved = JSON.parse(await file.readFile("utf8"));
          if (typeof saved.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(saved.fingerprint)) return unknownDelivery();
          if (saved.fingerprint !== fingerprint) return conflict();
          if (saved.accepted !== true || typeof saved.queued !== "boolean"
              || (saved.runId !== undefined && (typeof saved.runId !== "string" || !/^run_[a-f0-9-]{36}$/.test(saved.runId)))
              || (!saved.queued && !saved.runId)) return unknownDelivery();
          // Pi's in-flight queue is not durable across eviction or restart.
          if (saved.queued && saved.generation !== this.generation) return unknownDelivery();
          if (saved.delivery !== undefined && (!saved.queued || !["steer", "followUp"].includes(saved.delivery))) {
            return unknownDelivery();
          }
          return { accepted: true, duplicate: true, runId: saved.runId,
            ...(saved.queued ? { queued: true } : {}), ...(saved.delivery ? { delivery: saved.delivery } : {}) };
        } finally {
          await file.close();
        }
      }
      try {
        // Preserve conflict detection even for a handled input with unknown
        // side effects. A torn reservation still blocks re-execution.
        await claim.writeFile(JSON.stringify({ fingerprint }));
      } finally {
        await claim.close();
      }
    } catch {
      return unknownDelivery();
    }

    // Leave the reservation in place on any ambiguous exception.
    const result = await send();
    if (!result.accepted) {
      if (result.reason === "message_delivery_unknown") return result;
      await unlink(path).catch(() => {});
      return result;
    }
    const temp = path + "." + randomUUID();
    let created = false;
    try {
      const file = await open(temp, "wx", 0o600);
      created = true;
      try {
        await file.writeFile(JSON.stringify({
          accepted: true, fingerprint, delivery: result.delivery, generation: this.generation, runId: result.runId, queued: result.queued === true,
        }));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temp, path);
    } catch {
      // Already accepted. Preserve the original acknowledgement and leave
      // the exclusive reservation blocking a second execution.
      if (created) await unlink(temp).catch(() => {});
    }
    return result;
  }
}
