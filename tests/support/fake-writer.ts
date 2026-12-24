import type { GitHubIssueRef } from "../../src/index.js";

/** Where the webhook comments to a person: what it said, in order. */
export class FakeWriter {
  readonly said: { readonly issue: GitHubIssueRef; readonly body: string }[] = [];
  /** What the next comments throw, in order. */
  readonly failures: Error[] = [];

  createComment(issue: GitHubIssueRef, body: string): Promise<{ id: number }> {
    this.said.push({ issue, body });
    const failure = this.failures.shift();
    return failure === undefined ? Promise.resolve({ id: 1 }) : Promise.reject(failure);
  }
}
