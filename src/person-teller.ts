import type { GitHubWritePort } from "./github-write-port.js";
import type { GitHubIssueRef } from "./issue-ref.js";
import { NOTE_OPENING } from "./marker.js";

/** Who is told, and where: the person who commented, on their thread. */
export interface Addressee {
  readonly issue: GitHubIssueRef;
  readonly login: string;
}

/**
 * Tells a person, in a comment on the thread, why their answer was not taken. In the background: GitHub's delivery does
 * not wait for it, and a failure to tell goes to `onError` and changes nothing.
 */
export class PersonTeller {
  readonly #telling = new Set<Promise<void>>();

  constructor(
    private readonly writer: Pick<GitHubWritePort, "createComment">,
    private readonly onError: (error: unknown) => void,
  ) {}

  /** `onUnsaid`: called when the comment could not be posted. */
  tell({ issue, login }: Addressee, text: string, onUnsaid?: () => void): void {
    const telling = this.writer
      .createComment(issue, `${NOTE_OPENING}\n@${login} ${text}`)
      .then(
        () => undefined,
        (error: unknown) => {
          onUnsaid?.();
          this.onError(error);
        },
      )
      .finally(() => this.#telling.delete(telling));
    this.#telling.add(telling);
  }

  /** Resolves once everything said so far has been posted, or has failed. */
  async settled(): Promise<void> {
    while (this.#telling.size > 0) await Promise.all(this.#telling);
  }
}
