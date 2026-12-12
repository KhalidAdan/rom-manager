import { Button, buttonVariants } from "@/components/atoms/button";
import { DetailsIntent } from "@/lib/intents";
import { System } from "@/generated/prisma/client";
import { Form, Link, useNavigation } from "react-router";

interface PlayControlsProps {
  id: number;
  system: System;
}

export function PlayControls({ id, system }: PlayControlsProps) {
  let isSubmitting = useNavigation().state === "submitting";
  return (
    <>
      <Link
        to={`/play/${system.title}/${id}`}
        data-pad-start
        className={buttonVariants({ variant: "default" })}
      >
        Play Now
      </Link>
      <Form
        method="POST"
        action={`/details/${system.title}/${id}`}
      >
        <input type="hidden" name="intent" value={DetailsIntent.ReturnGame} />
        <input type="hidden" name="gameId" value={id} />
        <Button type="submit" variant="outline" disabled={isSubmitting}>
          Return Game
        </Button>
      </Form>
    </>
  );
}
