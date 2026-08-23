/**
 * Automatic prompt caching for Anthropic models through the Vercel AI SDK.
 *
 * Anthropic's prefix cache is opt-in per request: without `cache_control`
 * breakpoints, every step of an agent loop re-pays the full input rate on a
 * prompt whose prefix (tool definitions → system → conversation) is byte-stable
 * across steps. This middleware places the breakpoints on every request, so
 * caching works without touching call sites, on the direct API and on Bedrock
 * alike (Bedrock has no automatic caching).
 *
 * Placement, three of the four allowed breakpoints:
 *  - the last system message: tools render before system, so this one point
 *    caches the tool definitions and the system prompt together;
 *  - the last two non-system messages: the trailing point caches the whole
 *    conversation up to this step, and the one before it keeps the previous
 *    step's entry within the provider's 20-block lookback even when a single
 *    step appends many tool-result blocks.
 */
import type { LanguageModelMiddleware } from "ai";

export interface AnthropicCacheOptions {
	/** Cache lifetime. `"5m"` (default) is refreshed by every step of a turn;
	 *  `"1h"` costs more to write and suits long idle gaps between turns. */
	ttl?: "5m" | "1h";
}

type PromptMessage = {
	role: string;
	providerOptions?: Record<string, Record<string, unknown>>;
};

export function anthropicCache(
	options: AnthropicCacheOptions = {},
): LanguageModelMiddleware {
	const cacheControl =
		options.ttl === "1h" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" };
	const stamp = <T extends PromptMessage>(msg: T): T => ({
		...msg,
		providerOptions: {
			...msg.providerOptions,
			anthropic: { ...msg.providerOptions?.anthropic, cacheControl },
		},
	});
	return {
		specificationVersion: "v4",
		transformParams: async ({ params }) => {
			const prompt = [...params.prompt];
			let trailing = 0;
			for (let i = prompt.length - 1; i >= 0 && trailing < 2; i--) {
				const msg = prompt[i];
				if (!msg || msg.role === "system") continue;
				prompt[i] = stamp(msg);
				trailing++;
			}
			for (let i = prompt.length - 1; i >= 0; i--) {
				const msg = prompt[i];
				if (!msg || msg.role !== "system") continue;
				prompt[i] = stamp(msg);
				break;
			}
			return { ...params, prompt };
		},
	};
}
