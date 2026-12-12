import { Button } from "@/components/atoms/button";
import { ArrowLeft } from "lucide-react";
import { useNavigate } from "react-router";

type PageHeaderProps = { title: string; children?: React.ReactNode };

export function PageHeader({ title, children }: PageHeaderProps) {
  let navigate = useNavigate();
  return (
    <header className="mb-8 grid justify-items-start gap-4">
      <Button variant="link" className="px-0" onClick={() => navigate(-1)}>
        <ArrowLeft className="mr-2" aria-hidden /> Go back
      </Button>
      <div className="flex w-full flex-wrap items-end justify-between gap-4">
        <h1 className="font-serif text-5xl">{title}</h1>
        {children}
      </div>
    </header>
  );
}
