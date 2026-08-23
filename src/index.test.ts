import { describe, expect, it } from "vitest";
import { anthropicCache } from "./index.js";

const anthropicCacheMiddleware = anthropicCache();

const CACHE = { anthropic: { cacheControl: { type: "ephemeral" } } };

async function transform(prompt: unknown[]): Promise<Array<Record<string, unknown>>> {
	const out = await anthropicCacheMiddleware.transformParams?.({
		type: "generate",
		params: { prompt } as never,
		model: {} as never,
	});
	return (out as { prompt: Array<Record<string, unknown>> }).prompt;
}

describe("anthropic prompt-cache middleware", () => {
	it("stamps the last system message and the last two non-system messages", async () => {
		const prompt = await transform([
			{ role: "system", content: "instructions" },
			{ role: "user", content: [{ type: "text", text: "turn 1" }] },
			{ role: "assistant", content: [{ type: "text", text: "reply 1" }] },
			{ role: "user", content: [{ type: "text", text: "turn 2" }] },
		]);
		expect(prompt[0]?.providerOptions).toEqual(CACHE); // system → tools+system point
		expect(prompt[1]?.providerOptions).toBeUndefined(); // early turn untouched
		expect(prompt[2]?.providerOptions).toEqual(CACHE); // second-to-last
		expect(prompt[3]?.providerOptions).toEqual(CACHE); // trailing point
	});

	it("stamps tool-result steps mid-loop (the shape every agent step resends)", async () => {
		const prompt = await transform([
			{ role: "system", content: "instructions" },
			{ role: "user", content: [{ type: "text", text: "do the thing" }] },
			{ role: "assistant", content: [{ type: "tool-call", toolCallId: "t1" }] },
			{ role: "tool", content: [{ type: "tool-result", toolCallId: "t1" }] },
		]);
		expect(prompt[2]?.providerOptions).toEqual(CACHE);
		expect(prompt[3]?.providerOptions).toEqual(CACHE);
	});

	it("merges with existing providerOptions instead of clobbering them", async () => {
		const prompt = await transform([
			{ role: "system", content: "instructions" },
			{
				role: "user",
				content: [{ type: "text", text: "hi" }],
				providerOptions: { anthropic: { other: true }, openai: { keep: 1 } },
			},
		]);
		expect(prompt[1]?.providerOptions).toEqual({
			anthropic: { other: true, cacheControl: { type: "ephemeral" } },
			openai: { keep: 1 },
		});
	});

	it("handles a system-only prompt without stamping twice", async () => {
		const prompt = await transform([{ role: "system", content: "instructions" }]);
		expect(prompt[0]?.providerOptions).toEqual(CACHE);
	});
});

describe("ttl", () => {
	it("stamps the 1h lifetime when asked", async () => {
		const out = await anthropicCache({ ttl: "1h" }).transformParams?.({
			type: "generate",
			params: { prompt: [{ role: "system", content: "s" }] } as never,
			model: {} as never,
		});
		const prompt = (out as { prompt: Array<Record<string, unknown>> }).prompt;
		expect(prompt[0]?.providerOptions).toEqual({
			anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } },
		});
	});
});
