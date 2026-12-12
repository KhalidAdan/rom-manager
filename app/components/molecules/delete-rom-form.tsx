import { getFormProps, getInputProps, useForm } from "@conform-to/react";
import { getZodConstraint, parseWithZod } from "@conform-to/zod/v4";
import { Form } from "react-router";
import { z } from "zod";
import { Button } from "../atoms/button";
import { Input } from "../atoms/input";

export let DeleteROM = z.object({
  id: z.number(),
  intent: z.literal("delete-rom"),
  alsoDeleteSaves: z.boolean().optional(),
});

export type DeleteROM = z.infer<typeof DeleteROM>;

export function DeleteROMForm({
  id,
  saveCount = 0,
}: {
  id: number;
  saveCount?: number;
}) {
  let [form, fields] = useForm({
    constraint: getZodConstraint(DeleteROM),
    onValidate({ formData }) {
      return parseWithZod(formData, {
        schema: DeleteROM,
      });
    },
    defaultValue: {
      id,
    },
  });

  return (
    <Form
      {...getFormProps(form)}
      method="POST"
      onSubmit={(e) => {
        if (!confirm("Are you sure you want to delete this rom?")) {
          e.preventDefault();
        }
      }}
    >
      <Input {...getInputProps(fields.id, { type: "hidden" })} />
      {saveCount > 0 && (
        <label className="flex items-center gap-2 mb-2 text-sm">
          <input type="checkbox" name="alsoDeleteSaves" required />
          Also erase everyone&apos;s cloud saves for this game
        </label>
      )}
      <Button
        variant="destructive"
        type="submit"
        name="intent"
        value="delete-rom"
      >
        Delete game permanently
      </Button>
    </Form>
  );
}
