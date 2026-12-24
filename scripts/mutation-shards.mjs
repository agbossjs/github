/**
 * The shards of the mutation run (agbossjs/agboss#1213): the files a payment-grade guarantee rests on, with the
 * tests that must kill every mutant in them. `MUTATION_SHARD=<name> npm run test:mutation`.
 */
const SHARDS = {
  // the webhook's signature check, its replay ledger and the rules every delivery passes
  signature: {
    timeoutMS: 60_000,
    mutate: [
      "src/signature.ts",
      "src/delivery-ledger.ts",
      "src/eligibility.ts",
      "src/answer.ts",
      "src/comment-answerer.ts",
      "src/unusable-answer.ts",
      "src/explanations.ts",
      "src/failed-answers.ts",
      "src/standing-comment.ts",
      "src/addressed.ts",
      "src/typed-text.ts",
      "src/said-notes.ts",
      "src/quoted-ask.ts",
      "src/answer-refusal.ts",
      "src/answer-recorder.ts",
      "src/membership.ts",
      "src/team.ts",
      "src/mentions.ts",
      "src/fence.ts",
      "src/person-teller.ts",
      "src/webhook-app.ts",
    ],
    tests: [
      "tests/signature.test.ts",
      "tests/delivery-ledger.test.ts",
      "tests/answer.test.ts",
      "tests/addressed.test.ts",
      "tests/typed-text.test.ts",
      "tests/said-notes.test.ts",
      "tests/quoted-ask.test.ts",
      "tests/webhook.test.ts",
      "tests/webhook-answers.test.ts",
      "tests/webhook-inbound.test.ts",
      "tests/whole-answer.test.ts",
      "tests/card-limits.test.ts",
      "tests/nearest-card.test.ts",
      "tests/github-groups.test.ts",
      "tests/github-not-now.test.ts",
      "tests/card.test.ts",
      "tests/poll-candidates.test.ts",
    ],
  },
  // which pause a comment answers, and the poll's cursor, rotation and idempotence
  cursor: {
    timeoutMS: 60_000,
    mutate: [
      "src/poll-candidates.ts",
      "src/github-poll.ts",
      "src/external-ref.ts",
      "src/pause-lookup.ts",
      "src/card-thread.ts",
      "src/other-cards.ts",
      "src/comment-binding.ts",
      "src/marker.ts",
      "src/missing-input.ts",
      "src/json.ts",
    ],
    tests: [
      "tests/poll.test.ts",
      "tests/poll-candidates.test.ts",
      "tests/refs.test.ts",
      "tests/marker.test.ts",
      "tests/card-limits.test.ts",
      "tests/hold-missing-input.test.ts",
      "tests/payload.test.ts",
      "tests/webhook.test.ts",
      "tests/webhook-answers.test.ts",
      "tests/nearest-card.test.ts",
      "tests/channel.test.ts",
      "tests/github-groups.test.ts",
    ],
  },
};

/** The shard `MUTATION_SHARD` names (default `signature`); a name of none fails. */
export function chosenShard() {
  const name = process.env.MUTATION_SHARD ?? "signature";
  const shard = SHARDS[name];
  if (shard === undefined)
    throw new Error(`MUTATION_SHARD: "${name}" is none of ${Object.keys(SHARDS).join(", ")}`);
  return { name, ...shard };
}
