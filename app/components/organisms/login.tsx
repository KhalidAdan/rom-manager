import { Button, buttonVariants } from "@/components/atoms/button";
import { getCacheManager } from "@/lib/cache/cache.client";
import { forgetViewer } from "@/lib/offline/viewer";
import { cn } from "@/lib/utils";
import { action } from "@/routes/auth.$provider";
import { getFormProps, getInputProps, useForm } from "@conform-to/react";
import { getZodConstraint, parseWithZod } from "@conform-to/zod/v4";
import { KeyRound, LoaderIcon } from "lucide-react";
import { useEffect } from "react";
import { Link, useFetcher } from "react-router";
import { z } from "zod";
import { Input } from "../atoms/input";
import { Label } from "../atoms/label";

let FormSchema = z.object({
  email: z.string({ message: "email must not be empty" }).email().min(1),
  password: z.string({ message: "password must not be empty" }).min(1),
});

type LoginProps = {
  signInWith: "accounts" | "pocket-id";
  redirectTo: string;
  problem: string | null;
};

export function Login({ signInWith, redirectTo, problem }: LoginProps) {
  // Whoever signs in next on this browser shouldn't see the last person's
  // shelves while their own load, nor their games when offline.
  useEffect(() => {
    forgetViewer();
    void getCacheManager().clearAll();
  }, []);

  return (
    <div className="h-full w-full lg:grid lg:min-h-[600px] lg:grid-cols-2 xl:min-h-[800px]">
      <div className="flex items-center justify-center py-12">
        <div className="mx-auto grid w-[350px] gap-6">
          <div className="grid gap-2 text-center">
            <h1 className="text-3xl font-bold">Welcome!</h1>
          </div>
          {problem && (
            <p role="alert" className="text-center text-sm text-destructive">
              {problem}
            </p>
          )}
          {signInWith === "pocket-id" ? (
            <PocketIdSignIn redirectTo={redirectTo} />
          ) : (
            <PasswordSignIn redirectTo={redirectTo} />
          )}
          <Link
            to={`/pair?${new URLSearchParams({ redirectTo })}`}
            className={buttonVariants({ variant: "link" })}
          >
            Use a code from another device
          </Link>
        </div>
      </div>
      <div className="hidden bg-muted lg:block">
        <img
          src="/login-photo.jpg"
          alt="Shelves of retro game cartridges"
          width="1920"
          height="1080"
          className="h-full w-full object-cover dark:brightness-[0.8] dark:grayscale"
        />
      </div>
    </div>
  );
}

function PocketIdSignIn({ redirectTo }: { redirectTo: string }) {
  return (
    <div className="grid gap-3 text-center">
      {/* A plain link: the browser itself has to go to Pocket ID and back */}
      <a
        href={`/sign-in/start?${new URLSearchParams({ redirectTo })}`}
        className={cn(buttonVariants({ size: "lg" }), "w-full")}
      >
        <KeyRound className="mr-2" size={18} aria-hidden />
        Continue with Pocket ID
      </a>
      <p className="text-sm text-muted-foreground">
        Sign in with your passkey. No password needed here.
      </p>
    </div>
  );
}

function PasswordSignIn({ redirectTo }: { redirectTo: string }) {
  let [form, fields] = useForm({
    constraint: getZodConstraint(FormSchema),
    onValidate({ formData }) {
      return parseWithZod(formData, {
        schema: FormSchema,
      });
    },
  });
  let fetcher = useFetcher<typeof action>({ key: "authenticate" });

  return (
    <fetcher.Form
      method="POST"
      action={`/auth/form?${new URLSearchParams({ redirectTo })}`}
      {...getFormProps(form)}
    >
      <div className="grid gap-2">
        <div className="grid gap-1">
          <Label className="sr-only" htmlFor={fields.email.id}>
            Email
          </Label>
          <Input
            {...getInputProps(fields.email, { type: "email" })}
            className="rounded-lg placeholder:opacity-50"
            placeholder="name@example.com"
            autoCapitalize="none"
            autoComplete="email"
            autoCorrect="off"
            required
          />
          <Label className="sr-only" htmlFor={fields.password.id}>
            Password
          </Label>
          <Input
            {...getInputProps(fields.password, { type: "password" })}
            placeholder="Enter a password"
            className="rounded-lg placeholder:opacity-50"
            required
          />
        </div>
        <Button
          variant="default"
          type="submit"
          name="intent"
          value="form-auth"
          className="mt-2"
        >
          {fetcher.state === "submitting" && (
            <LoaderIcon className="animate-spin mr-2" />
          )}{" "}
          Authenticate
        </Button>
        {fetcher.data?.error && <p role="alert">{fetcher.data.error}</p>}
      </div>
    </fetcher.Form>
  );
}
