const crypto = require("crypto");
const WORDS = ["amber", "basil", "cedar", "delta", "ember", "fable", "grove", "hazel", "indigo", "jasper", "kite", "lotus",
  "mango", "nectar", "olive", "pearl", "quartz", "river", "sable", "tulip", "umber", "violet", "willow", "zephyr"];
/** Easy to type, hard to guess: e.g. "mango-river-48213" */
function tempPassword() {
  const w = () => WORDS[crypto.randomInt(WORDS.length)];
  return `${w()}-${w()}-${crypto.randomInt(10000, 100000)}`;
}
module.exports = { tempPassword };
