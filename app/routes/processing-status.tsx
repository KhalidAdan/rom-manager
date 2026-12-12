import { Button, buttonVariants } from "@/components/atoms/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/atoms/card";
import { Progress } from "@/components/atoms/progress";
import { requireAdmin } from "@/lib/auth/auth.server";
import { getCacheManager } from "@/lib/cache/cache.client";
import { POLLING_INTERVAL } from "@/lib/const";
import {
  hasWaitingRoms,
  importStatus,
  retryImport,
  startImport,
} from "@/lib/jobs";
import { useEffect } from "react";
import {
  ActionFunctionArgs,
  Form,
  Link,
  LoaderFunctionArgs,
  redirect,
  useLoaderData,
  useNavigation,
  useRevalidator,
} from "react-router";

/** Opening this page starts on any waiting ROMs, without the usual minute's wait. */
export async function loader({ request }: LoaderFunctionArgs) {
  await requireAdmin(request);
  let status = await importStatus();
  // After a problem it's up to them: this page asks again every two seconds
  if (!status?.problem && (await hasWaitingRoms())) {
    await startImport();
    status = await importStatus();
  }
  if (!status) throw redirect("/explore");
  return status;
}

export async function action({ request }: ActionFunctionArgs) {
  await requireAdmin(request);
  await retryImport();
  return null;
}

let games = (count: number) => (count === 1 ? "1 game" : `${count} games`);

export default function ProcessingStatus() {
  let status = useLoaderData<typeof loader>();
  let isRetrying = useNavigation().formMethod === "POST";
  let { isRunning, problem, total, added, failed, withoutDetails } = status;
  useRefreshWhile(isRunning);

  useEffect(() => {
    // This browser keeps its own copy of the library, without the new games
    if (!isRunning) void getCacheManager().clearAll();
  }, [isRunning]);

  let title = isRunning
    ? "Adding your games"
    : problem
      ? "Your games aren't all in yet"
      : `${games(added)} added`;
  let description = isRunning
    ? "Looking up art and details for each one. You can leave this page: it carries on without you."
    : (problem ?? (added > 0 ? "Find them in your library." : null));

  return (
    <div className="min-h-screen w-full flex items-center justify-center relative overflow-hidden p-4">
      <div
        className="absolute inset-0 bg-cover bg-center z-0 blur-sm"
        style={{ backgroundImage: "url('/explore.jpg')" }}
      />
      <div className="absolute inset-0 bg-black opacity-75"></div>
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,var(--tw-gradient-stops))] from-transparent via-black/5 to-black max-h-screen" />
      <div className="absolute inset-0 bg-linear-to-t from-black from-1% via-black/10 to-transparent max-h-screen" />

      <Card className="relative z-20 w-full max-w-md">
        <CardHeader>
          <CardTitle role="status">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>

        <CardContent className="grid gap-4 text-sm">
          {(isRunning || problem) && (
            <div className="grid gap-2">
              <Progress
                value={total > 0 ? ((added + failed.length) / total) * 100 : 0}
                aria-label="Games added"
              />
              <p className="flex justify-between gap-4">
                <span className="truncate text-muted-foreground">
                  {status.lookingUp}
                </span>
                <span className="shrink-0 tabular-nums">
                  {added} of {total}
                </span>
              </p>
            </div>
          )}
          {failed.length > 0 && (
            <Titles heading={`${games(failed.length)} couldn't be added`}>
              {failed.map(({ title, reason }) => `${title}: ${reason}`)}
            </Titles>
          )}
          {withoutDetails.length > 0 && (
            <Titles
              heading={`${games(withoutDetails.length)} added without art or details, because nothing was found under the file's name`}
            >
              {withoutDetails}
            </Titles>
          )}
        </CardContent>

        <CardFooter className="flex flex-wrap gap-3">
          <Link
            to="/explore"
            className={buttonVariants({
              variant: isRunning ? "outline" : "default",
            })}
          >
            Go to your library
          </Link>
          {!isRunning && (problem || failed.length > 0) && (
            <Form method="post">
              <Button type="submit" variant="outline" disabled={isRetrying}>
                Try again
              </Button>
            </Form>
          )}
        </CardFooter>
      </Card>
    </div>
  );
}

function Titles({
  heading,
  children,
}: {
  heading: string;
  children: string[];
}) {
  return (
    <div className="grid gap-1">
      <p>{heading}</p>
      <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-muted-foreground">
        {children.map((text, index) => (
          <li key={index}>{text}</li>
        ))}
      </ul>
    </div>
  );
}

function useRefreshWhile(isActive: boolean) {
  let { state, revalidate } = useRevalidator();
  useEffect(() => {
    if (!isActive || state !== "idle") return;
    let timer = setTimeout(() => void revalidate(), POLLING_INTERVAL);
    return () => clearTimeout(timer);
  }, [isActive, state, revalidate]);
}
