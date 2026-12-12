import { Button, buttonVariants } from "@/components/atoms/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/atoms/card";
import { Checkbox } from "@/components/atoms/checkbox";
import { Input } from "@/components/atoms/input";
import { Label } from "@/components/atoms/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { RomUploader } from "@/components/organisms/rom-uploader";
import { requireAdmin, requireUser } from "@/lib/auth/auth.server";
import { UserRoles } from "@/lib/auth/providers.server";
import { cache } from "@/lib/cache/cache.server";
import { DetailsIntent } from "@/lib/intents";
import { prisma } from "@/lib/prisma.server";
import { RefusalReason } from "@/lib/refusal-reasons";
import { cn } from "@/lib/utils";
import { Submission } from "@conform-to/react";
import { parseWithZod } from "@conform-to/zod/v4";
import {
  ActionFunctionArgs,
  data,
  Form,
  Link,
  LoaderFunctionArgs,
  redirect,
  useFetcher,
  useLoaderData,
} from "react-router";
import { z } from "zod";

enum Intent {
  DISALLOW_SIGNUP = "disallow-signup",
  ALLOW_SIGNUP = "allow-signup",
  UPDATE_SHOW_CATEGORY_RECS = "update-show-category-recs",
  UPDATE_SHOW_DISCOVERY = "update-show-discovery",
  UPDATE_SPOTLIGHT_INCOMPLETE_GAME = "update-spotlight-incomplete-game",
}

let AllowSignup = z.object({
  userId: z.number(),
  intent: z.literal(Intent.ALLOW_SIGNUP),
});

type AllowSignup = z.infer<typeof AllowSignup>;

let DisallowSignup = z.object({
  userId: z.number(),
  intent: z.literal(Intent.DISALLOW_SIGNUP),
});

type DisallowSignup = z.infer<typeof DisallowSignup>;

let UpdateSettingSchema = z.object({
  intent: z.enum([
    Intent.UPDATE_SHOW_CATEGORY_RECS,
    Intent.UPDATE_SHOW_DISCOVERY,
    Intent.UPDATE_SPOTLIGHT_INCOMPLETE_GAME,
  ]),
  value: z
    .enum(["0", "1", "true", "false"])
    .catch("false")
    .transform((value) => value == "true" || value == "1"),
});

type UpdateSettingSchema = z.infer<typeof UpdateSettingSchema>;

export async function loader({ request }: LoaderFunctionArgs) {
  let user = await requireUser(request);
  if (user.roleId !== UserRoles.ADMIN) {
    return redirect(`/explore?reason=${RefusalReason.NOT_ALLOWED}`);
  }

  let [settings, users, gamesLocked] = await Promise.all([
    prisma.settings.findFirstOrThrow(),
    prisma.user.findMany({
      omit: { password: true },
      where: {
        id: {
          not: user.id,
        },
      },
    }),
    prisma.game.findMany({
      where: {
        borrowVoucher: {
          returnedAt: null,
          expiresAt: {
            gt: new Date(),
          },
        },
      },
      select: {
        id: true,
        title: true,
        system: {
          select: {
            title: true,
          },
        },
        borrowVoucher: {
          select: {
            id: true,
            createdAt: true,
            expiresAt: true,
            user: {
              select: {
                id: true,
                email: true,
                displayName: true,
              },
            },
          },
        },
      },
    }),
  ]);

  return {
    settings,
    users,
    gamesLocked,
  };
}

async function allowSignup(submission: Submission<AllowSignup>) {
  if (submission.status !== "success") {
    return data(submission.reply(), {
      status: submission.status === "error" ? 400 : 200,
    });
  }

  let { userId } = submission.value;
  return await prisma.user.update({
    omit: { password: true },
    where: {
      id: userId,
    },
    data: {
      signupVerifiedAt: new Date(),
    },
  });
}

async function disallowSignup(submission: Submission<DisallowSignup>) {
  if (submission.status !== "success") {
    return data(submission.reply(), {
      status: submission.status === "error" ? 400 : 200,
    });
  }
  let { userId } = submission.value;

  await prisma.user.delete({ where: { id: userId } });
  // Their borrow vouchers went with them, so cached pages are wrong now.
  cache.clear();
  return data({ success: true });
}

async function updateSetting(submission: Submission<UpdateSettingSchema>) {
  if (submission.status !== "success") {
    return data(submission.reply(), {
      status: submission.status === "error" ? 400 : 200,
    });
  }

  let { intent, value } = submission.value;

  let updateData: Partial<{
    showCategoryRecs: boolean;
    showDiscovery: boolean;
    spotlightIncompleteGame: boolean;
  }> = {};

  switch (intent) {
    case Intent.UPDATE_SHOW_CATEGORY_RECS:
      updateData.showCategoryRecs = value;
      break;
    case Intent.UPDATE_SHOW_DISCOVERY:
      updateData.showDiscovery = value;
      break;
    case Intent.UPDATE_SPOTLIGHT_INCOMPLETE_GAME:
      updateData.spotlightIncompleteGame = value;
      break;
  }

  await prisma.settings.update({
    where: { id: 1 },
    data: updateData,
  });

  return data({ success: true });
}

export async function action({ request }: ActionFunctionArgs) {
  await requireAdmin(request);
  let formData = await request.formData();
  let intent = formData.get("intent");

  switch (intent) {
    case Intent.ALLOW_SIGNUP: {
      let submission = parseWithZod(formData, {
        schema: AllowSignup,
      });
      return await allowSignup(submission);
    }
    case Intent.DISALLOW_SIGNUP: {
      let submission = parseWithZod(formData, {
        schema: DisallowSignup,
      });
      return await disallowSignup(submission);
    }
    case Intent.UPDATE_SHOW_CATEGORY_RECS:
    case Intent.UPDATE_SHOW_DISCOVERY:
    case Intent.UPDATE_SPOTLIGHT_INCOMPLETE_GAME: {
      let submission = parseWithZod(formData, {
        schema: UpdateSettingSchema,
      });
      return await updateSetting(submission);
    }
    default: {
      throw new Error("Invalid intent");
    }
  }
}

export default function SettingsPage() {
  let data = useLoaderData<{
    settings: {
      id: number;
      showCategoryRecs: boolean;
      showDiscovery: boolean;
      spotlightIncompleteGame: boolean;
      onboardingComplete: Date | null;
    };
    users: {
      id: number;
      email: string;
      displayName: string | null;
      created_at: Date;
      updated_at: Date | null;
      signupVerifiedAt: Date | null;
      roleId: number;
    }[];
    gamesLocked: {
      id: number;
      borrowVoucher: {
        id: number;
        user: {
          id: number;
          email: string;
          displayName: string | null;
        };
        createdAt: Date;
        expiresAt: Date;
      } | null;
      title: string;
      system: {
        title: string;
      };
    }[];
  }>();

  let {
    settings: { showCategoryRecs, showDiscovery, spotlightIncompleteGame },
    users,
    gamesLocked,
  } = data;

  let fetcher = useFetcher({ key: "settings-fetcher" });
  let handleCheckboxChange = (intent: Intent, checked: boolean) => {
    fetcher.submit({ intent, value: checked.toString() }, { method: "POST" });
  };

  return (
    <div className="min-h-screen p-8 bg-muted/15">
      <header className="max-w-6xl mx-auto flex justify-between mb-14">
        <h1 className="text-2xl font-bold mb-4 tracking-tight font-mono italic">
          {"{"} ROMSTHO {"}"}
        </h1>
        <Link
          to="/explore"
          className={cn(
            buttonVariants({ variant: "link" }),
            "font-mono italic"
          )}
        >
          Explore
        </Link>
      </header>
      <div className="max-w-6xl mx-auto space-y-8">
        <h1 className="text-3xl font-semibold">Settings</h1>
        <nav aria-label="Devices" className="flex flex-wrap gap-3">
          <Link to="/link" className={buttonVariants({ variant: "outline" })}>
            Sign in a device
          </Link>
          <Link to="/deck" className={buttonVariants({ variant: "outline" })}>
            Put it on a Steam Deck
          </Link>
        </nav>
        <div className="grid gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Add games</CardTitle>
              <CardDescription>
                They're copied to the server, so everyone here can borrow them.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <RomUploader />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>User Management</CardTitle>
              <CardDescription>
                Allow and disallow signups, and delete users off of your server.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Person</TableHead>
                    <TableHead>Signup Date</TableHead>
                    <TableHead>Allow Date</TableHead>
                    <TableHead className="text-center">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.length > 0 ? (
                    users.map((user) => (
                      <TableRow key={user.id}>
                        <TableCell>{user.displayName ?? user.email}</TableCell>
                        <TableCell>
                          {String(user.created_at).slice(0, 25)}
                        </TableCell>
                        <TableCell>
                          {user.signupVerifiedAt &&
                            String(user.signupVerifiedAt).slice(0, 25)}
                        </TableCell>
                        <TableCell>
                          <Form
                            method="POST"
                            onSubmit={(event) => {
                              let { submitter } =
                                event.nativeEvent as SubmitEvent;
                              if (
                                (submitter as HTMLButtonElement | null)
                                  ?.value === Intent.DISALLOW_SIGNUP &&
                                !confirm(
                                  `Remove ${user.displayName ?? user.email}? Their cloud saves and history are deleted too.`
                                )
                              ) {
                                event.preventDefault();
                              }
                            }}
                          >
                            <Input
                              name="userId"
                              id="userId"
                              type="hidden"
                              value={user.id}
                            />
                            <div className="flex space-x-2 justify-center">
                              {user.signupVerifiedAt == null && (
                                <Button
                                  name="intent"
                                  value={Intent.ALLOW_SIGNUP}
                                  size="sm"
                                  type="submit"
                                >
                                  Approve
                                </Button>
                              )}
                              <Button
                                name="intent"
                                value={Intent.DISALLOW_SIGNUP}
                                size="sm"
                                variant="destructive"
                                type="submit"
                              >
                                {user.signupVerifiedAt == null
                                  ? "Decline"
                                  : "Delete"}
                              </Button>
                            </div>
                          </Form>
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center py-4">
                        No users yet, invite some people to sign up!
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Borrowed Games</CardTitle>
              <CardDescription>
                Manage games currently borrowed by users
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Game Title</TableHead>
                    <TableHead>Borrower</TableHead>
                    <TableHead>Borrow Date</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {gamesLocked.length > 0 ? (
                    gamesLocked.map((game) => (
                      <TableRow key={game.id}>
                        <TableCell>{game.title}</TableCell>
                        <TableCell>
                          {game.borrowVoucher?.user.displayName ??
                            game.borrowVoucher?.user.email}
                        </TableCell>
                        <TableCell>
                          {String(game.borrowVoucher?.createdAt).slice(0, 25)}
                        </TableCell>
                        <TableCell>
                          <Form
                            method="POST"
                            action={`/details/${game.system.title}/${game.id}`}
                            navigate={false}
                          >
                            <Input
                              type="hidden"
                              name="gameId"
                              value={game.id}
                            />
                            <Button
                              size="sm"
                              variant="destructive"
                              type="submit"
                              name="intent"
                              value={DetailsIntent.AdminRevokeBorrow}
                            >
                              Revoke
                            </Button>
                          </Form>
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center py-4">
                        No borrow vouchers have been given out
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Explore Page Settings</CardTitle>
              <CardDescription>
                Customize your explore page experience
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="showRecommendations"
                  defaultChecked={showCategoryRecs}
                  onCheckedChange={(checked) =>
                    handleCheckboxChange(
                      Intent.UPDATE_SHOW_CATEGORY_RECS,
                      checked as boolean
                    )
                  }
                />
                <Label htmlFor="showRecommendations">
                  Show Category Recommendation (e.g Adventure, Role Playing
                  Games) Lists
                </Label>
              </div>
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="showDiscoveryQueue"
                  defaultChecked={showDiscovery}
                  onCheckedChange={(checked) =>
                    handleCheckboxChange(
                      Intent.UPDATE_SHOW_DISCOVERY,
                      checked as boolean
                    )
                  }
                />
                <Label htmlFor="showDiscoveryQueue">Show Discovery Queue</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="showIncompleteGameData"
                  checked={spotlightIncompleteGame}
                  onCheckedChange={(checked) =>
                    handleCheckboxChange(
                      Intent.UPDATE_SPOTLIGHT_INCOMPLETE_GAME,
                      checked as boolean
                    )
                  }
                />
                <Label htmlFor="showIncompleteGameData">
                  Spotlight games that have incomplete information (like missing
                  art, summaries, etc.)
                </Label>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
