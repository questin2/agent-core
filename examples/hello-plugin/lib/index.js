// src/index.ts
import Schema from "@deepseek-ai/schemastery";
var name = "example-hello";
var Config = Schema.object({
  greeting: Schema.string().default("Hello").description("\u95EE\u5019\u8BED\u524D\u7F00"),
  maxRetries: Schema.number().default(3).description("\u91CD\u8BD5\u6B21\u6570")
});
var capabilities = [
  {
    name: "greet",
    summary: "\u6309\u540D\u5B57\u751F\u6210\u95EE\u5019\u8BED",
    triggers: ["\u95EE\u5019", "\u6253\u62DB\u547C", "greet"],
    tags: ["example", "text"],
    parameters: [
      {
        name: "name",
        type: "string",
        required: true,
        description: "\u8981\u95EE\u5019\u7684\u4EBA"
      },
      {
        name: "times",
        type: "number",
        required: false,
        default: 1,
        description: "\u91CD\u590D\u6B21\u6570"
      }
    ],
    handler(input, context) {
      const target = typeof input.name === "string" ? input.name : "world";
      const times = Math.max(1, Number(input.times) || 1);
      const greeting = `Hello, ${target}.`;
      context.logger("greet capability invoked", { target, times });
      return { greeting: greeting.repeat(times), times };
    }
  }
];
function apply(ctx, config) {
  ctx.effect(() => {
    const logger = ctx.logger(name);
    logger.info("example plugin loaded", {
      greeting: config.greeting,
      maxRetries: config.maxRetries
    });
    return () => logger.info("example plugin disposed");
  });
}
export {
  Config,
  apply,
  capabilities,
  name
};
//# sourceMappingURL=index.js.map