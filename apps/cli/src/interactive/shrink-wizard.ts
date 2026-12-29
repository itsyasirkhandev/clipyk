import { SHRINK_PRESETS, type ShrinkPresetId } from "@clipyk/core";
import { askInput } from "./ask-input";
import { confirm, select, text, unwrap } from "./prompts";

const WIZARD_PRESET_ORDER: readonly ShrinkPresetId[] = [
  "discord",
  "whatsapp-light",
  "email",
  "messenger",
  "discord-nitro",
  "whatsapp",
  "instagram",
  "gif-discord",
  "gif-4mb",
  "gif-2mb",
];

/**
 * Interactive CLI wizard for `clipyk shrink` launched from the main menu.
 * Returns the exact argv to re-enter the CLI so the equivalent command is printed.
 */
export async function shrinkWizard(): Promise<string[]> {
  const input = await askInput();
  const choice = unwrap<string>(
    await select({
      message: "Where is this video going?",
      initialValue: "discord",
      options: [
        ...WIZARD_PRESET_ORDER.map((id) => ({
          value: id,
          label: SHRINK_PRESETS[id].label,
          hint: SHRINK_PRESETS[id].hint,
        })),
        { value: "__custom__", label: "Custom size", hint: "e.g. 10MB, 5MB, 500KB" },
      ],
    }),
  );

  let target = choice;
  if (choice === "__custom__") {
    target = unwrap<string>(
      await text({
        message: "Target file size (e.g. 10MB, 8MB, 500KB)",
        placeholder: "10MB",
        defaultValue: "10MB",
      }),
    ).trim();
  }

  const copyToClipboard = unwrap<boolean>(
    await confirm({
      message: "Copy finished file to clipboard for direct paste?",
      initialValue: false,
    }),
  );

  const argv = ["shrink", input, "--target", target];
  if (copyToClipboard) argv.push("--clipboard");
  return argv;
}
