import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { CommandId, ProviderInstanceId, ProviderSessionId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as IdAllocator from "./IdAllocator.ts";

const EVENT_UUID_V7 = /^event:[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

it.effect("allocates compact monotonic UUIDv7 event ids across contexts", () =>
  Effect.gen(function* () {
    const ids = yield* IdAllocator.IdAllocatorV2;
    const allocate = ids.allocate.event({
      threadId: ThreadId.make("thread:z"),
      commandId: CommandId.make("command:z"),
      providerSessionId: ProviderSessionId.make("provider-session:z"),
    });

    const first = yield* allocate;
    const second = yield* allocate;
    yield* TestClock.adjust("1 millis");
    const third = yield* ids.allocate.event({
      threadId: ThreadId.make("thread:a"),
    });

    assert.match(first, EVENT_UUID_V7);
    assert.isTrue(first < second && second < third);
  }).pipe(Effect.provide(IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layerSecureRandom)))),
);

it.effect("gives each profile its own shared session and recognizes all of them", () =>
  Effect.gen(function* () {
    const ids = yield* IdAllocator.IdAllocatorV2;
    const codex = ProviderInstanceId.make("codex");
    const plain = ids.derive.providerSession({ providerInstanceId: codex });
    const coder = ids.derive.providerSession({ providerInstanceId: codex, profileId: "coder" });

    assert.equal(ids.derive.providerSession({ providerInstanceId: codex, profileId: null }), plain);
    assert.notEqual(coder, plain);
    assert.notInclude(coder, "coder");
    assert.isTrue(IdAllocator.isSharedProviderSession(plain, codex));
    assert.isTrue(IdAllocator.isSharedProviderSession(coder, codex));
    assert.isFalse(
      IdAllocator.isSharedProviderSession(coder, ProviderInstanceId.make("codex-work")),
    );
    const own = yield* ids.allocate.providerSession({
      providerInstanceId: codex,
      threadId: ThreadId.make("thread:z"),
    });
    assert.isFalse(IdAllocator.isSharedProviderSession(own, codex));
  }).pipe(Effect.provide(IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layerSecureRandom)))),
);
