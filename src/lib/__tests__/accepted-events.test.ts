import { expect, it } from "vitest";
import { acceptedEvents$, rememberAccepted } from "../accepted-events.ts";
import { NOW, OTHER_SECRET, signed } from "./signed-events.ts";

it("remembers what each relay confirmed, for one account at a time", () => {
  const url = "wss://a.example/";
  const held = () =>
    acceptedEvents$.value.get(url)?.map(({ event }) => event.id);
  const profile = signed(0, NOW);
  const follows = signed(3, NOW);
  rememberAccepted([url], profile);
  rememberAccepted([url], follows);
  expect(held()).toEqual([profile.id, follows.id]);
  const other = signed(0, NOW, { secret: OTHER_SECRET });
  rememberAccepted([url], other);
  expect(held()).toEqual([other.id]);
});
