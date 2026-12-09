"use client";

import { useState, use, useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Lock, Eye, EyeOff, CheckCircle2 } from "lucide-react";
import Input from "@/components/ui/Input";
import Button from "@/components/custom/Button";
import { apiPost } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { AUTH_QUERY_KEYS } from "@/hooks/useAuth";
import { getRoleHomePath } from "@/lib/rbac";
import type { AuthUser } from "@/types";
import toast from "react-hot-toast";

const resetPasswordSchema = z
  .object({
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .regex(
        /^(?=.*[a-zA-Z])(?=.*\d)/,
        "Password must contain at least one letter and one number",
      ),
    confirmPassword: z.string().min(1, "Please confirm your password"),
  })

  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

type ResetPasswordFormValues = z.infer<typeof resetPasswordSchema>;

export default function ResetPasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const unwrappedParams = use(params);
  const token = unwrappedParams.token;
  const router = useRouter();
  const queryClient = useQueryClient();
  const { setVendor, setInitialized } = useAuthStore();
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [loading, setLoading] = useState(false);
  const [destinationPath, setDestinationPath] = useState("/dashboard");

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordSchema),
    mode: "onTouched",
  });

  const onSubmit = async (data: ResetPasswordFormValues) => {
    setLoading(true);
    try {
      const authUser = await apiPost<AuthUser>(`/auth/reset-password/${token}`, {
        password: data.password,
      });
      let nextPath = "/login";
      if (authUser && authUser._id) {
        setVendor(authUser);
        setInitialized(true);
        queryClient.setQueryData(AUTH_QUERY_KEYS.me, authUser);
        const role = authUser.user?.role || authUser.role || "owner";
        nextPath = authUser.role === "admin" && !authUser.user?.isTeamMember ? "/admin" : getRoleHomePath(role);
      }
      setDestinationPath(nextPath);
      setIsSuccess(true);
      toast.success("Password reset successfully!");
      redirectTimerRef.current = setTimeout(() => {
        router.replace(nextPath);
      }, 1500);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Failed to reset password. The link may have expired.";
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex items-center justify-center h-full px-6 py-12">
      <div className="w-full max-w-md bg-white p-8 rounded-2xl border border-gray-100 shadow-sm">
        {isSuccess ? (
          <div className="text-center py-4">
            <div className="mx-auto w-12 h-12 bg-green-50 text-brand-700 rounded-full flex items-center justify-center mb-4">
              <CheckCircle2 size={28} />
            </div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">
              Password reset successful
            </h2>
            <p className="text-sm text-gray-600 mb-6">
              Your password has been updated. Redirecting you to your workspace...
            </p>
            <Link
              href={destinationPath}
              className="inline-block w-full py-3 px-4 rounded-xl bg-brand-700 hover:bg-brand-800 text-white font-medium text-sm transition-colors text-center shadow-sm"
            >
              Continue to Workspace
            </Link>
          </div>
        ) : (
          <div>
            <div className="text-center mb-6">
              <h1 className="text-2xl font-bold text-gray-900">
                Set new password
              </h1>
              <p className="text-sm text-gray-500 mt-1">
                Choose a strong password with at least 8 characters, including a letter and a number.
              </p>
            </div>

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
              <Input
                label="New Password"
                type={showPassword ? "text" : "password"}
                placeholder="Enter new password"
                leftElement={<Lock size={16} />}
                error={errors.password?.message}
                rightElement={
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="text-gray-400 hover:text-gray-600 transition-colors"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                }
                {...register("password")}
              />

              <Input
                label="Confirm New Password"
                type={showConfirmPassword ? "text" : "password"}
                placeholder="Confirm new password"
                leftElement={<Lock size={16} />}
                error={errors.confirmPassword?.message}
                rightElement={
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((s) => !s)}
                    className="text-gray-400 hover:text-gray-600 transition-colors"
                  >
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                }
                {...register("confirmPassword")}
              />

              <Button
                type="submit"
                variant="primary"
                className="w-full mt-2"
                isLoading={loading}
              >
                Reset Password
              </Button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
