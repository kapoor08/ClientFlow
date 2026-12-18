"use client";

import { useActionState, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle } from "lucide-react";
import { m as motion } from "framer-motion";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ControlledInput } from "@/components/form/controlled/input/ControlledInput";
import { ControlledSelect } from "@/components/form/controlled/select/ControlledSelect";
import { ControlledTextarea } from "@/components/form/controlled/input/ControlledTextarea";
import { Button } from "@/components/ui/button";
import { contactMethods } from "@/config/contact";
import { type ContactActionState, submitContactFormAction } from "@/server/actions/contact";
import { TurnstileWidget } from "@/components/security/TurnstileWidget";

const SUBJECT_OPTIONS = [
  { value: "General Inquiry", label: "General Inquiry" },
  { value: "Request a Demo", label: "Request a Demo" },
  { value: "Sales / Enterprise", label: "Sales / Enterprise" },
  { value: "Partnership", label: "Partnership" },
  { value: "Support", label: "Support" },
];

const contactFormSchema = z.object({
  name: z.string().trim().min(2, "Enter a valid name."),
  email: z.string().trim().email("Enter a valid email address."),
  company: z.string().trim().optional(),
  subject: z.string().trim().min(1, "Select a subject."),
  message: z.string().trim().min(10, "Add a bit more detail so we can help."),
});

type ContactFormValues = z.infer<typeof contactFormSchema>;

const ContactPage = () => {
  const initialState: ContactActionState = {
    status: "idle",
    message: "",
  };
  const [state, formAction, isPending] = useActionState(submitContactFormAction, initialState);
  const submitted = state.status === "success";

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<ContactFormValues>({
    resolver: zodResolver(contactFormSchema),
    defaultValues: {
      name: "",
      email: "",
      company: "",
      subject: "General Inquiry",
      message: "",
    },
  });

  const [captchaToken, setCaptchaToken] = useState("");

  const onSubmit = (values: ContactFormValues) => {
    const formData = new FormData();
    formData.set("name", values.name);
    formData.set("email", values.email);
    formData.set("company", values.company ?? "");
    formData.set("subject", values.subject);
    formData.set("message", values.message);
    formData.set("cf-turnstile-response", captchaToken);
    formAction(formData);
  };

  return (
    <>
      <section className="border-border relative overflow-hidden border-b">
        <div className="dot-grid dot-grid-fade absolute inset-0 opacity-40" />
        <div className="absolute inset-0" style={{ background: "var(--cf-hero-gradient)" }} />
        <div className="relative container py-14 md:py-20">
          <motion.div
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="mx-auto max-w-3xl text-center"
          >
            <h1 className="font-display text-foreground text-3xl font-bold tracking-tight md:text-4xl lg:text-5xl">
              Get in <span className="text-primary text-glow">touch</span>
            </h1>
            <p className="text-muted-foreground mx-auto mt-4 max-w-xl text-base">
              Have a question, want a demo, or ready to start? We&apos;d love to hear from you.
            </p>
          </motion.div>
        </div>
      </section>

      <section className="py-12 md:py-16">
        <div className="container">
          <div className="mx-auto grid max-w-5xl gap-10 lg:grid-cols-2">
            <div>
              <h2 className="font-display text-foreground text-lg font-bold">Send us a message</h2>
              {submitted ? (
                <div className="border-border bg-card mt-5 rounded-xl border p-8 text-center">
                  <h3 className="font-display text-foreground text-base font-semibold">
                    Thank you!
                  </h3>
                  <p className="text-muted-foreground mt-2 text-base">
                    We&apos;ll get back to you within 24 hours.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4">
                  {state.status === "error" ? (
                    <div className="border-error-border bg-error-surface text-error rounded-xl border px-4 py-3 text-sm">
                      {state.message}
                    </div>
                  ) : null}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <ControlledInput
                      name="name"
                      label="Full Name*"
                      control={control}
                      error={errors.name}
                      placeholder="Jane Doe"
                      autoComplete="name"
                      disabled={isPending}
                      className="mt-1"
                      labelClassName="text-sm"
                    />
                    <ControlledInput
                      name="email"
                      label="Work Email*"
                      type="email"
                      control={control}
                      error={errors.email}
                      placeholder="jane@agency.com"
                      autoComplete="email"
                      disabled={isPending}
                      className="mt-1"
                      labelClassName="text-sm"
                    />
                  </div>

                  <ControlledInput
                    name="company"
                    label="Company"
                    control={control}
                    error={errors.company}
                    placeholder="Acme Agency"
                    autoComplete="organization"
                    disabled={isPending}
                    className="mt-1"
                    labelClassName="text-sm"
                  />

                  <ControlledSelect
                    name="subject"
                    label="Subject"
                    control={control}
                    error={errors.subject}
                    options={SUBJECT_OPTIONS}
                    disabled={isPending}
                  />

                  <ControlledTextarea
                    name="message"
                    label="Message*"
                    control={control}
                    error={errors.message}
                    placeholder="Tell us how we can help..."
                    rows={4}
                    disabled={isPending}
                    className="mt-1"
                  />

                  <TurnstileWidget onToken={setCaptchaToken} />

                  <Button type="submit" size="sm" className="cursor-pointer" disabled={isPending}>
                    {isPending ? (
                      <>
                        <LoaderCircle size={14} className="mr-1.5 animate-spin" />
                        Sending...
                      </>
                    ) : (
                      "Send Message"
                    )}
                  </Button>
                </form>
              )}
            </div>

            <div>
              <h2 className="font-display text-foreground text-lg font-bold">
                Other ways to reach us
              </h2>
              <div className="mt-5 space-y-3">
                {contactMethods.map((m) => (
                  <div
                    key={m.title}
                    className="border-border bg-card hover:border-primary/30 flex gap-3 rounded-xl border p-4 transition-all"
                  >
                    <div className="bg-primary/8 text-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
                      <m.icon size={18} />
                    </div>
                    <div>
                      <h3 className="font-display text-foreground text-base font-semibold">
                        {m.title}
                      </h3>
                      <p className="text-primary text-base font-medium">{m.value}</p>
                      <p className="text-muted-foreground text-sm">{m.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
};

export default ContactPage;
