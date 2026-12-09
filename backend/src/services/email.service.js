/**
 * Email & Notification Delivery Service
 * Ready for Resend / Termii API credentials, with robust logging for local testing.
 */

import { escapeHtml, getPrimaryFrontendUrl } from "../utils/html.js";

export const sendEmail = async ({ to, subject, html, text }) => {
  // L4: Validate recipient email address safety guard
  if (!to || typeof to !== "string" || !to.includes("@")) {
    console.warn(`⚠️ [Email Skipped] Invalid or missing recipient: "${to}" for subject: "${subject}"`);
    return { success: false, skipped: true, reason: "Invalid or missing recipient email" };
  }

  // If RESEND_API_KEY is provided, dispatch via Resend (works in both dev and prod)
  if (process.env.RESEND_API_KEY) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM || "Vendra <onboarding@resend.dev>",
          to,
          subject,
          html: html || `<p>${escapeHtml(text).replace(/\n/g, "<br/>")}</p>`,
          text,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const rawText = await response.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = { raw: rawText };
      }
      if (!response.ok) {
        console.error("❌ Resend API Error:", data);
        return { success: false, error: data };
      }
      console.log(`✅ 📧 [Resend Sent] To: ${to} | Subject: ${subject} | ID: ${data.id}`);
      return { success: true, data };
    } catch (err) {
      console.error("❌ Failed to send email via Resend:", err.message);
      return { success: false, error: err.message };
    }
  }

  // Fallback: local terminal logging when RESEND_API_KEY is not configured
  if (process.env.NODE_ENV === "production") {
    console.warn("⚠️ [RESEND_API_KEY Missing] Real email delivery skipped in production. To send live emails, add RESEND_API_KEY in your server environment (Render dashboard).");
  }
  console.log(`\n📧 [MOCK EMAIL LOG] To: ${to} | Subject: ${subject}`);
  if (text) console.log(`📝 Content: ${text}\n`);
  return { success: true, mocked: true };
};


export const sendPasswordResetEmail = async (email, resetUrl) => {
  const safeResetUrl = escapeHtml(resetUrl);
  const subject = "Reset your Vendra password";
  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
      <h2 style="color: #0D6B31;">Vendra</h2>
      <p>Hello,</p>
      <p>We received a request to reset your Vendra store password.</p>
      <div style="margin: 24px 0;">
        <a href="${safeResetUrl}" style="background-color: #0D6B31; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Reset Password</a>
      </div>
      <p style="color: #666; font-size: 14px;">This link will expire in 60 minutes. If you did not request this, please ignore this email.</p>
    </div>
  `;
  const text = `Reset your Vendra password by visiting: ${resetUrl}`;
  return sendEmail({ to: email, subject, html, text });
};

export const sendWelcomeTrialEmail = async (email, { businessName, trialDays = 14 }) => {
  const safeBusinessName = escapeHtml(businessName);
  const subject = `Welcome to Vendra — Your ${trialDays}-Day Free Trial on The Stitch Plan`;
  const dashboardUrl = `${getPrimaryFrontendUrl()}/dashboard`;
  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
      <h2 style="color: #0D6B31;">Vendra</h2>
      <p>Hello <strong>${safeBusinessName}</strong>,</p>
      <p>Welcome to Vendra! Your account has been activated with a <strong>${trialDays}-day free trial on The Stitch Plan</strong>.</p>
      <p>Here is what you have unlocked during your trial:</p>
      <ul>
        <li>Up to <strong>50 ready-to-wear products</strong> with variant inventory</li>
        <li><strong>Bespoke customer demands</strong> & body measurements manager</li>
        <li>Fabric & material requirements with supplier tracking</li>
        <li>Customer debt & balance collection tracking</li>
      </ul>
      <div style="margin: 24px 0;">
        <a href="${escapeHtml(dashboardUrl)}" style="background-color: #0D6B31; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Open Your Dashboard</a>
      </div>
      <p style="color: #666; font-size: 14px;">No credit card required. Enjoy building your fashion business!</p>
    </div>
  `;
  const text = `Welcome to Vendra! Your ${trialDays}-day free trial on The Stitch Plan is now active. Access your dashboard at: ${dashboardUrl}`;
  return sendEmail({ to: email, subject, html, text });
};

export const sendSubscriptionExpiringEmail = async (email, { businessName, plan = "Stitch", daysLeft = 3, renewUrl }) => {
  const safeBusinessName = escapeHtml(businessName);
  const safePlan = escapeHtml(plan);
  const subject = `Action Required: Your Vendra ${plan} Plan expires in ${daysLeft} day${daysLeft !== 1 ? "s" : ""}`;
  const url = renewUrl || `${getPrimaryFrontendUrl()}/dashboard/settings?tab=billing`;
  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
      <h2 style="color: #0D6B31;">Vendra</h2>
      <p>Hello <strong>${safeBusinessName}</strong>,</p>
      <p>Your subscription/trial on <strong>The ${safePlan} Plan</strong> will expire in <strong>${daysLeft} day${daysLeft !== 1 ? "s" : ""}</strong>.</p>
      <p>To keep your expanded product catalog (50 products) and active bespoke orders without interruption, renew or upgrade your subscription before it ends.</p>
      <div style="margin: 24px 0;">
        <a href="${escapeHtml(url)}" style="background-color: #0D6B31; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Renew / Upgrade Plan</a>
      </div>
      <p style="color: #666; font-size: 14px;">If not renewed, your account will automatically transition to the Free plan (5 products, 5 orders/month).</p>
    </div>
  `;
  const text = `Your Vendra ${plan} Plan expires in ${daysLeft} day(s). Renew now at: ${url}`;
  return sendEmail({ to: email, subject, html, text });
};

export const sendSubscriptionExpiredEmail = async (email, { businessName, plan = "Stitch", upgradeUrl }) => {
  const safeBusinessName = escapeHtml(businessName);
  const safePlan = escapeHtml(plan);
  const subject = `Your Vendra ${plan} Plan has expired — Account moved to Free plan`;
  const url = upgradeUrl || `${getPrimaryFrontendUrl()}/dashboard/settings?tab=billing`;
  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
      <h2 style="color: #0D6B31;">Vendra</h2>
      <p>Hello <strong>${safeBusinessName}</strong>,</p>
      <p>Your <strong>The ${safePlan} Plan</strong> has ended. Your store has now been moved to the <strong>Free Plan</strong>.</p>
      <p>On the Free Plan:</p>
      <ul>
        <li>You can manage up to <strong>5 products</strong></li>
        <li>Record up to <strong>5 orders / bespoke demands per month</strong></li>
      </ul>
      <p>Your existing data is safe. You can upgrade anytime to unlock higher limits.</p>
      <div style="margin: 24px 0;">
        <a href="${escapeHtml(url)}" style="background-color: #0D6B31; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Upgrade Back to Stitch (₦4,900/mo)</a>
      </div>
    </div>
  `;
  const text = `Your Vendra ${plan} Plan has expired and your store is now on the Free Plan. Upgrade anytime at: ${url}`;
  return sendEmail({ to: email, subject, html, text });
};

export const sendOnlinePaymentConfirmationEmail = async (email, {
  customerName = "Valued Customer",
  invoiceNumber,
  amountPaid,
  balanceRemaining = 0,
  orderNumber,
  storeName = "Vendra Store",
  viewUrl,
  receiptDownloadUrl,
}) => {
  const subject = `Payment Confirmed: ${invoiceNumber} — ${storeName}`;
  const formattedAmount = `₦${Number(amountPaid || 0).toLocaleString()}`;
  const formattedBalance = `₦${Number(balanceRemaining || 0).toLocaleString()}`;
  const url = viewUrl || getPrimaryFrontendUrl();
  const downloadUrl = receiptDownloadUrl || (url.includes("/i/") ? `${url}?download=receipt` : `${url}`);
  const safeStoreName = escapeHtml(storeName);
  const safeCustomerName = escapeHtml(customerName);
  const safeInvoiceNumber = escapeHtml(invoiceNumber);
  const safeOrderNumber = orderNumber ? escapeHtml(orderNumber) : "";

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff;">
      <div style="border-bottom: 2px solid #0D6B31; padding-bottom: 16px; margin-bottom: 20px;">
        <h2 style="color: #0D6B31; margin: 0; font-size: 22px;">${safeStoreName}</h2>
        <p style="color: #6b7280; margin: 4px 0 0 0; font-size: 13px;">Payment Receipt & Confirmation</p>
      </div>
      <p style="font-size: 15px; color: #111827;">Hello <strong>${safeCustomerName}</strong>,</p>
      <p style="font-size: 14px; color: #374151; line-height: 1.5;">
        Thank you for your payment! We have successfully received and verified your payment of <strong>${formattedAmount}</strong> for Invoice <strong>${safeInvoiceNumber}</strong>${safeOrderNumber ? ` (Order #${safeOrderNumber})` : ""}.
      </p>

      <div style="background-color: #f9fafb; border-radius: 8px; padding: 16px; margin: 20px 0; border: 1px solid #f3f4f6;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Invoice Number:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: #111827;">${safeInvoiceNumber}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Amount Paid:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: #0D6B31;">${formattedAmount}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Outstanding Balance:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: ${balanceRemaining > 0 ? '#b91c1c' : '#0D6B31'};">
              ${balanceRemaining > 0 ? formattedBalance : "₦0 (Fully Paid)"}
            </td>
          </tr>
        </table>
      </div>

      <div style="margin: 24px 0; text-align: center;">
        <a href="${downloadUrl}" style="background-color: #0D6B31; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 14px; display: inline-block; margin-right: 8px; margin-bottom: 8px;">Download Receipt (PDF)</a>
        <a href="${url}" style="background-color: #f3f4f6; color: #111827; border: 1px solid #d1d5db; padding: 12px 20px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; display: inline-block; margin-bottom: 8px;">View Live Invoice</a>
      </div>
      <p style="color: #9ca3af; font-size: 12px; text-align: center; margin-top: 24px; border-top: 1px solid #f3f4f6; padding-top: 16px;">
        Powered by Vendra Fashion Commerce OS
      </p>
    </div>
  `;

  const text = `Payment Confirmed for ${invoiceNumber}: ${formattedAmount} received. Balance remaining: ${balanceRemaining > 0 ? formattedBalance : "₦0"}. Download Receipt (PDF): ${downloadUrl} | View Invoice: ${url}`;
  return sendEmail({ to: email, subject, html, text });
};

export const sendManualPaymentProofPromptEmail = async (vendorEmail, {
  vendorName = "Merchant",
  invoiceNumber,
  customerName = "Customer",
  amount,
  senderName,
  bankName,
  reference,
  proofImageUrl,
  reviewUrl,
}) => {
  const subject = `⚠️ Action Required: New Payment Proof Uploaded for Invoice ${invoiceNumber}`;
  const formattedAmount = `₦${Number(amount || 0).toLocaleString()}`;
  const url = reviewUrl || `${getPrimaryFrontendUrl()}/dashboard/invoices`;
  const safeVendorName = escapeHtml(vendorName);
  const safeCustomerName = escapeHtml(customerName);
  const safeInvoiceNumber = escapeHtml(invoiceNumber);
  const safeSenderName = escapeHtml(senderName || "Not provided");
  const safeBankName = bankName ? escapeHtml(bankName) : "";
  const safeReference = reference ? escapeHtml(reference) : "";

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff;">
      <div style="border-bottom: 2px solid #f59e0b; padding-bottom: 16px; margin-bottom: 20px;">
        <h2 style="color: #92400e; margin: 0; font-size: 20px;">Payment Proof Verification Needed</h2>
        <p style="color: #6b7280; margin: 4px 0 0 0; font-size: 13px;">Customer submitted bank transfer details</p>
      </div>
      <p style="font-size: 15px; color: #111827;">Hello <strong>${safeVendorName}</strong>,</p>
      <p style="font-size: 14px; color: #374151; line-height: 1.5;">
        Customer <strong>${safeCustomerName}</strong> has just submitted a bank transfer payment proof for Invoice <strong>${safeInvoiceNumber}</strong>. Please check your bank account and confirm receipt.
      </p>

      <div style="background-color: #fffbeb; border-radius: 8px; padding: 16px; margin: 20px 0; border: 1px solid #fef3c7;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #78350f;">Reported Amount:</td>
            <td style="padding: 6px 0; font-weight: 700; text-align: right; color: #92400e;">${formattedAmount}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #78350f;">Sender Account Name:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: #111827;">${safeSenderName}</td>
          </tr>
          ${safeBankName ? `<tr><td style="padding: 6px 0; color: #78350f;">Sender Bank:</td><td style="padding: 6px 0; font-weight: 600; text-align: right; color: #111827;">${safeBankName}</td></tr>` : ""}
          ${safeReference ? `<tr><td style="padding: 6px 0; color: #78350f;">Transfer Ref / Notes:</td><td style="padding: 6px 0; font-weight: 600; text-align: right; color: #111827;">${safeReference}</td></tr>` : ""}
        </table>
      </div>

      ${proofImageUrl ? `
        <div style="margin: 20px 0; text-align: center;">
          <a href="${proofImageUrl}" target="_blank" style="display: inline-block; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; max-width: 250px;">
            <img src="${proofImageUrl}" alt="Payment Receipt" style="width: 100%; max-height: 200px; object-fit: cover; display: block;" />
            <div style="padding: 6px; font-size: 12px; background: #f3f4f6; color: #374151;">Click to view receipt image</div>
          </a>
        </div>
      ` : ""}

      <div style="margin: 24px 0; text-align: center;">
        <a href="${url}" style="background-color: #0D6B31; color: white; padding: 12px 28px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 14px; display: inline-block;">Open Invoice & Verify Payment</a>
      </div>
      <p style="color: #9ca3af; font-size: 12px; text-align: center; margin-top: 24px; border-top: 1px solid #f3f4f6; padding-top: 16px;">
        Once verified in your dashboard, the order status and customer receipt will automatically update.
      </p>
    </div>
  `;

  const text = `Action Required: Customer ${customerName} submitted a payment proof of ${formattedAmount} for Invoice ${invoiceNumber}. Review and confirm at: ${url}`;
  return sendEmail({ to: vendorEmail, subject, html, text });
};

/**
 * Notifies the store / merchant when an online payment is received for an invoice.
 */
export const sendStorePaymentNotificationEmail = async (vendorEmail, {
  vendorName = "Merchant",
  invoiceNumber,
  customerName = "Customer",
  amountPaid,
  balanceRemaining = 0,
  channel = "Paystack Online",
  viewUrl,
}) => {
  const formattedAmount = `₦${Number(amountPaid || 0).toLocaleString()}`;
  const formattedBalance = `₦${Number(balanceRemaining || 0).toLocaleString()}`;
  const subject = `💰 Payment Received: ${formattedAmount} for Invoice #${invoiceNumber}`;
  const url = viewUrl || `${getPrimaryFrontendUrl()}/dashboard/invoices`;
  const safeVendorName = escapeHtml(vendorName);
  const safeCustomerName = escapeHtml(customerName);
  const safeInvoiceNumber = escapeHtml(invoiceNumber);
  const safeChannel = escapeHtml(channel);

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff;">
      <div style="border-bottom: 2px solid #0D6B31; padding-bottom: 16px; margin-bottom: 20px;">
        <h2 style="color: #0D6B31; margin: 0; font-size: 20px;">Payment Received!</h2>
        <p style="color: #6b7280; margin: 4px 0 0 0; font-size: 13px;">Funds successfully processed & recorded</p>
      </div>
      <p style="font-size: 15px; color: #111827;">Hello <strong>${safeVendorName}</strong>,</p>
      <p style="font-size: 14px; color: #374151; line-height: 1.5;">
        You have received a payment of <strong>${formattedAmount}</strong> for Invoice <strong>#${safeInvoiceNumber}</strong> from customer <strong>${safeCustomerName}</strong> via ${safeChannel}.
      </p>

      <div style="background-color: #f0fdf4; border-radius: 8px; padding: 16px; margin: 20px 0; border: 1px solid #bbf7d0;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #166534;">Invoice Number:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: #111827;">#${safeInvoiceNumber}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #166534;">Amount Collected:</td>
            <td style="padding: 6px 0; font-weight: 700; text-align: right; color: #0D6B31;">${formattedAmount}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #166534;">Remaining Balance:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: ${balanceRemaining > 0 ? '#b91c1c' : '#0D6B31'};">
              ${balanceRemaining > 0 ? formattedBalance : "₦0 (Fully Settled)"}
            </td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #166534;">Payment Channel:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: #111827;">${safeChannel}</td>
          </tr>
        </table>
      </div>

      <div style="margin: 24px 0; text-align: center;">
        <a href="${url}" style="background-color: #0D6B31; color: white; padding: 12px 28px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 14px; display: inline-block;">View Invoice in Dashboard</a>
      </div>
      <p style="color: #9ca3af; font-size: 12px; text-align: center; margin-top: 24px; border-top: 1px solid #f3f4f6; padding-top: 16px;">
        Vendra Fashion Commerce OS • Real-Time Financial Management
      </p>
    </div>
  `;

  const text = `Payment Received: ${formattedAmount} received for Invoice #${invoiceNumber} from ${customerName}. Outstanding balance: ${balanceRemaining > 0 ? formattedBalance : "₦0"}. View invoice: ${url}`;
  return sendEmail({ to: vendorEmail, subject, html, text });
};

/**
 * Notifies the store / merchant via email when a new order is placed on their storefront or dashboard.
 */
export const sendNewOrderNotificationEmail = async (vendorEmail, {
  vendorName = "Merchant",
  orderId,
  orderNumber,
  customerName = "Customer",
  customerPhone = "",
  customerEmail = "",
  deliveryAddress = {},
  deliveryFee = 0,
  items = [],
  subtotal = 0,
  discountAmount = 0,
  totalAmount = 0,
  depositPaid = 0,
  balanceOwed = 0,
  paymentMethod = "whatsapp",
  paymentReference = "",
  status = "pending",
  notes = "",
  source = "storefront",
  isStorefront,
}) => {
  const shortOrderId = orderNumber || String(orderId).slice(-6).toUpperCase();
  const formattedTotal = `₦${Number(totalAmount || 0).toLocaleString("en-NG")}`;

  const normKey = String(source || "dashboard").toLowerCase().replace(/[\s-]+/g, "_");
  const isOnlineStore = isStorefront !== undefined
    ? Boolean(isStorefront)
    : normKey === "storefront" || normKey === "online_storefront";

  const SOURCE_CONFIG = {
    storefront: {
      label: "Online Storefront",
      badge: "🛍️ New Storefront Order",
      badgeBg: "#e8f5e9",
      badgeColor: "#0D6B31",
      heading: "You've received a new online order!",
      intro: `<strong>${customerName}</strong> just placed an order on your online storefront. Here are the order and delivery details:`,
      subject: `🛍️ New Storefront Order #${shortOrderId} received — ${formattedTotal} (${customerName})`,
      textPrefix: "New Storefront Order",
    },
    dm: {
      label: "Instagram DM",
      badge: "💬 New Order • Instagram DM",
      badgeBg: "#fdf2f8",
      badgeColor: "#be185d",
      heading: `New Order Recorded: #${shortOrderId}`,
      intro: `A new order for <strong>${customerName}</strong> via <strong>Instagram DM</strong> has been recorded in your workspace:`,
      subject: `💬 New Order #${shortOrderId} Recorded — ${formattedTotal} (${customerName} via Instagram DM)`,
      textPrefix: "New Order (Instagram DM)",
    },
    whatsapp: {
      label: "WhatsApp",
      badge: "💬 New Order • WhatsApp",
      badgeBg: "#f0fdf4",
      badgeColor: "#15803d",
      heading: `New Order Recorded: #${shortOrderId}`,
      intro: `A new order for <strong>${customerName}</strong> via <strong>WhatsApp</strong> has been recorded in your workspace:`,
      subject: `💬 New Order #${shortOrderId} Recorded — ${formattedTotal} (${customerName} via WhatsApp)`,
      textPrefix: "New Order (WhatsApp)",
    },
    walk_in: {
      label: "Walk-in Store",
      badge: "🏬 New Walk-In Order",
      badgeBg: "#eff6ff",
      badgeColor: "#1d4ed8",
      heading: `New Walk-In Order: #${shortOrderId}`,
      intro: `A new walk-in boutique order for <strong>${customerName}</strong> has been recorded in your workspace:`,
      subject: `🏬 New Walk-In Order #${shortOrderId} — ${formattedTotal} (${customerName})`,
      textPrefix: "New Walk-In Order",
    },
    call: {
      label: "Phone Call",
      badge: "📞 New Order • Phone Call",
      badgeBg: "#fefce8",
      badgeColor: "#a16207",
      heading: `New Order Recorded: #${shortOrderId}`,
      intro: `A new phone order for <strong>${customerName}</strong> has been recorded in your workspace:`,
      subject: `📞 New Order #${shortOrderId} Recorded — ${formattedTotal} (${customerName} via Phone Call)`,
      textPrefix: "New Order (Phone Call)",
    },
    dashboard: {
      label: "Manual Dashboard Entry",
      badge: "📋 New Order Recorded",
      badgeBg: "#f3f4f6",
      badgeColor: "#374151",
      heading: `New Order Recorded: #${shortOrderId}`,
      intro: `A new order for <strong>${customerName}</strong> has been recorded in your dashboard:`,
      subject: `📋 New Order #${shortOrderId} Recorded — ${formattedTotal} (${customerName})`,
      textPrefix: "New Order (Dashboard)",
    },
  };

  const channel = isOnlineStore
    ? SOURCE_CONFIG.storefront
    : (SOURCE_CONFIG[normKey] || {
        label: source || "Dashboard",
        badge: `📋 New Order • ${source || "Manual Entry"}`,
        badgeBg: "#f3f4f6",
        badgeColor: "#374151",
        heading: `New Order Recorded: #${shortOrderId}`,
        intro: `A new order for <strong>${customerName}</strong> has been recorded in your workspace:`,
        subject: `📋 New Order #${shortOrderId} Recorded — ${formattedTotal} (${customerName})`,
        textPrefix: `New Order (${source || "Manual"})`,
      });

  const subject = channel.subject;
  const dashboardOrderUrl = `${getPrimaryFrontendUrl()}/dashboard/orders/${orderId}`;
  const safeVendorName = escapeHtml(vendorName);
  const safeCustomerName = escapeHtml(customerName);
  const safeCustomerPhone = escapeHtml(customerPhone);
  const safeCustomerEmail = escapeHtml(customerEmail);
  const safePaymentRef = escapeHtml(paymentReference);
  const safeNotes = escapeHtml(notes);

  // Build items rows
  const itemRowsHtml = (items || []).map((item) => `
    <tr>
      <td style="padding: 10px 8px; border-bottom: 1px solid #f3f4f6; color: #111827;">
        <strong>${escapeHtml(item.productName || item.name || "Product")}</strong>
        ${item.variantLabel ? `<br><span style="font-size: 12px; color: #6b7280;">Option: ${escapeHtml(item.variantLabel)}</span>` : ""}
      </td>
      <td style="padding: 10px 8px; border-bottom: 1px solid #f3f4f6; text-align: center; color: #374151;">
        ${item.quantity}
      </td>
      <td style="padding: 10px 8px; border-bottom: 1px solid #f3f4f6; text-align: right; color: #111827; font-weight: 500;">
        ₦${Number(item.price || 0).toLocaleString("en-NG")}
      </td>
      <td style="padding: 10px 8px; border-bottom: 1px solid #f3f4f6; text-align: right; color: #111827; font-weight: 600;">
        ₦${(Number(item.price || 0) * Number(item.quantity || 1)).toLocaleString("en-NG")}
      </td>
    </tr>
  `).join("");

  const hasDelivery = Boolean(deliveryAddress?.street || deliveryAddress?.city || deliveryAddress?.state);
  const formattedAddress = hasDelivery
    ? `${deliveryAddress.street || ""}${deliveryAddress.city ? `, ${deliveryAddress.city}` : ""}${deliveryAddress.state ? `, ${deliveryAddress.state}` : ""}`
    : "No delivery address specified (In-store pickup / direct DM dispatch)";

  const cleanPhone = customerPhone ? customerPhone.replace(/\D/g, "") : "";
  const waLink = cleanPhone ? `https://wa.me/${cleanPhone.startsWith("0") ? `234${cleanPhone.slice(1)}` : cleanPhone}` : "";

  const PAYMENT_LABELS = {
    paystack: "Paystack Online (Paid)",
    bank_transfer: "Bank Transfer",
    cash: "Cash Payment",
    whatsapp: "WhatsApp / Direct Bank Transfer",
  };
  const paymentMethodLabel = PAYMENT_LABELS[paymentMethod] || (paymentMethod ? String(paymentMethod).toUpperCase() : (isOnlineStore ? "WhatsApp / Direct Bank Transfer" : "Not specified / Direct Settlement"));

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 620px; margin: auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 14px; background-color: #ffffff; color: #111827;">
      <div style="border-bottom: 2px solid #0D6B31; padding-bottom: 16px; margin-bottom: 24px;">
        <span style="display: inline-block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: ${channel.badgeColor}; background: ${channel.badgeBg}; padding: 4px 10px; border-radius: 4px; margin-bottom: 8px;">${channel.badge}</span>
        <h2 style="color: #111827; margin: 0; font-size: 22px; font-weight: 700;">${channel.heading}</h2>
        <p style="color: #6b7280; margin: 6px 0 0 0; font-size: 14px;">Order <strong>#${shortOrderId}</strong> • Channel: <strong>${channel.label}</strong></p>
      </div>

      <p style="font-size: 15px; line-height: 1.5; color: #374151;">
        Hello <strong>${safeVendorName}</strong>,
      </p>
      <p style="font-size: 15px; line-height: 1.5; color: #374151;">
        ${channel.intro.replace(customerName, safeCustomerName)}
      </p>

      <!-- Customer & Delivery Box -->
      <div style="background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 18px; margin: 20px 0;">
        <h3 style="margin: 0 0 12px 0; font-size: 13px; font-weight: 700; color: #111827; text-transform: uppercase; letter-spacing: 0.05em;">
          📍 Delivery & Customer Information
        </h3>
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 5px 0; color: #6b7280; width: 35%;">Order Channel:</td>
            <td style="padding: 5px 0; font-weight: 600; color: #111827;">${escapeHtml(channel.label)}</td>
          </tr>
          <tr>
            <td style="padding: 5px 0; color: #6b7280;">Customer Name:</td>
            <td style="padding: 5px 0; font-weight: 600; color: #111827;">${safeCustomerName}</td>
          </tr>
          <tr>
            <td style="padding: 5px 0; color: #6b7280;">Phone / WhatsApp:</td>
            <td style="padding: 5px 0; font-weight: 600; color: #111827;">
              ${safeCustomerPhone} ${waLink ? `(<a href="${waLink}" style="color: #0D6B31; text-decoration: underline;">Chat on WhatsApp</a>)` : ""}
            </td>
          </tr>
          ${customerEmail ? `
            <tr>
              <td style="padding: 5px 0; color: #6b7280;">Email:</td>
              <td style="padding: 5px 0; color: #111827;">${safeCustomerEmail}</td>
            </tr>
          ` : ""}
          <tr>
            <td style="padding: 5px 0; color: #6b7280; vertical-align: top;">Delivery Address:</td>
            <td style="padding: 5px 0; font-weight: 600; color: #111827; line-height: 1.4;">
              ${escapeHtml(formattedAddress)}
            </td>
          </tr>
          ${deliveryFee > 0 ? `
            <tr>
              <td style="padding: 5px 0; color: #6b7280;">Delivery Fee:</td>
              <td style="padding: 5px 0; font-weight: 600; color: #111827;">₦${Number(deliveryFee).toLocaleString("en-NG")}</td>
            </tr>
          ` : ""}
          <tr>
            <td style="padding: 5px 0; color: #6b7280;">Payment Method:</td>
            <td style="padding: 5px 0; font-weight: 600; color: ${paymentMethod === 'paystack' ? '#0D6B31' : '#111827'};">
              ${escapeHtml(paymentMethodLabel)}
            </td>
          </tr>
          ${paymentReference ? `
            <tr>
              <td style="padding: 5px 0; color: #6b7280;">Payment Ref:</td>
              <td style="padding: 5px 0; font-family: monospace; font-size: 12px; color: #4b5563;">${safePaymentRef}</td>
            </tr>
          ` : ""}
          ${notes ? `
            <tr>
              <td style="padding: 5px 0; color: #6b7280; vertical-align: top;">Order Notes:</td>
              <td style="padding: 5px 0; color: #374151; font-style: italic;">"${safeNotes}"</td>
            </tr>
          ` : ""}
        </table>
      </div>

      <!-- Items Table -->
      <h3 style="margin: 24px 0 10px 0; font-size: 13px; font-weight: 700; color: #111827; text-transform: uppercase; letter-spacing: 0.05em;">
        👗 Ordered Pieces
      </h3>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px; margin-bottom: 20px;">
        <thead>
          <tr style="background: #f9fafb; text-align: left; font-size: 12px; color: #6b7280; text-transform: uppercase;">
            <th style="padding: 8px;">Item</th>
            <th style="padding: 8px; text-align: center;">Qty</th>
            <th style="padding: 8px; text-align: right;">Price</th>
            <th style="padding: 8px; text-align: right;">Total</th>
          </tr>
        </thead>
        <tbody>
          ${itemRowsHtml}
        </tbody>
      </table>

      <!-- Totals Table -->
      <div style="background-color: #f9fafb; border-radius: 8px; padding: 14px 18px; margin-bottom: 24px;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          ${discountAmount > 0 ? `
            <tr>
              <td style="padding: 4px 0; color: #6b7280;">Subtotal:</td>
              <td style="padding: 4px 0; text-align: right; color: #111827;">₦${Number(subtotal).toLocaleString("en-NG")}</td>
            </tr>
            <tr>
              <td style="padding: 4px 0; color: #0D6B31;">Coupon Discount:</td>
              <td style="padding: 4px 0; text-align: right; color: #0D6B31;">-₦${Number(discountAmount).toLocaleString("en-NG")}</td>
            </tr>
          ` : ""}
          ${deliveryFee > 0 ? `
            <tr>
              <td style="padding: 4px 0; color: #6b7280;">Shipping / Delivery:</td>
              <td style="padding: 4px 0; text-align: right; color: #111827;">₦${Number(deliveryFee).toLocaleString("en-NG")}</td>
            </tr>
          ` : ""}
          <tr style="border-top: 1px solid #e5e7eb; font-size: 16px; font-weight: 700;">
            <td style="padding: 10px 0 4px 0; color: #111827;">Total Amount:</td>
            <td style="padding: 10px 0 4px 0; text-align: right; color: #0D6B31;">${formattedTotal}</td>
          </tr>
          <tr>
            <td style="padding: 4px 0; color: #6b7280; font-size: 13px;">Amount Paid / Deposit:</td>
            <td style="padding: 4px 0; text-align: right; font-weight: 600; color: #111827; font-size: 13px;">₦${Number(depositPaid).toLocaleString("en-NG")}</td>
          </tr>
          ${balanceOwed > 0 ? `
            <tr>
              <td style="padding: 4px 0; color: #b91c1c; font-size: 13px; font-weight: 600;">Balance Outstanding:</td>
              <td style="padding: 4px 0; text-align: right; font-weight: 700; color: #b91c1c; font-size: 13px;">₦${Number(balanceOwed).toLocaleString("en-NG")}</td>
            </tr>
          ` : `
            <tr>
              <td style="padding: 4px 0; color: #0D6B31; font-size: 13px;">Balance:</td>
              <td style="padding: 4px 0; text-align: right; font-weight: 600; color: #0D6B31; font-size: 13px;">₦0 (Fully Paid)</td>
            </tr>
          `}
        </table>
      </div>

      <!-- Action Button -->
      <div style="text-align: center; margin: 30px 0 20px 0;">
        <a href="${dashboardOrderUrl}" style="background-color: #0D6B31; color: #ffffff; padding: 13px 28px; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 14px; display: inline-block;">
          Open Order in Dashboard
        </a>
      </div>

      <p style="color: #9ca3af; font-size: 12px; text-align: center; margin-top: 28px; border-top: 1px solid #f3f4f6; padding-top: 16px;">
        Vendra Fashion Commerce OS • Automated Order Notification
      </p>
    </div>
  `;

  const text = `${channel.textPrefix} #${shortOrderId} received from ${customerName} (${customerPhone || "No phone"}) for ${formattedTotal}.\nChannel: ${channel.label}\nDelivery: ${formattedAddress}\nView order: ${dashboardOrderUrl}`;
  return sendEmail({ to: vendorEmail, subject, html, text });
};

/**
 * Sends order confirmation receipt to the customer when they provide an email.
 */
export const sendCustomerOrderConfirmationEmail = async (customerEmail, {
  storeName = "Boutique",
  vendorPhone = "",
  orderNumber,
  customerName = "Customer",
  deliveryAddress = {},
  deliveryFee = 0,
  items = [],
  totalAmount = 0,
  depositPaid = 0,
  balanceOwed = 0,
  paymentMethod = "whatsapp",
  status = "pending",
}) => {
  const shortOrderId = orderNumber;
  const formattedTotal = `₦${Number(totalAmount || 0).toLocaleString("en-NG")}`;
  const subject = `Your Order #${shortOrderId} Confirmation — ${storeName}`;

  const hasDelivery = Boolean(deliveryAddress?.street || deliveryAddress?.city || deliveryAddress?.state);
  const formattedAddress = hasDelivery
    ? `${deliveryAddress.street || ""}${deliveryAddress.city ? `, ${deliveryAddress.city}` : ""}${deliveryAddress.state ? `, ${deliveryAddress.state}` : ""}`
    : "In-store pickup / direct merchant dispatch";

  const cleanPhone = vendorPhone ? vendorPhone.replace(/\D/g, "") : "";
  const merchantWaLink = cleanPhone ? `https://wa.me/${cleanPhone.startsWith("0") ? `234${cleanPhone.slice(1)}` : cleanPhone}` : "";

  const safeStoreName = escapeHtml(storeName);
  const safeCustomerName = escapeHtml(customerName);
  const safeShortOrderId = escapeHtml(shortOrderId);
  const safeFormattedAddress = escapeHtml(formattedAddress);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #111827;">
      <div style="border-bottom: 2px solid #0D6B31; padding-bottom: 16px; margin-bottom: 20px;">
        <h2 style="color: #0D6B31; margin: 0; font-size: 22px;">${safeStoreName}</h2>
        <p style="color: #6b7280; margin: 4px 0 0 0; font-size: 13px;">Order Confirmation #${safeShortOrderId}</p>
      </div>

      <p style="font-size: 15px; color: #111827;">Hello <strong>${safeCustomerName}</strong>,</p>
      <p style="font-size: 14px; color: #374151; line-height: 1.5;">
        Thank you for your order! We have safely received your order and are preparing your pieces.
      </p>

      <div style="background-color: #f9fafb; border-radius: 8px; padding: 16px; margin: 20px 0; border: 1px solid #f3f4f6;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Order Number:</td>
            <td style="padding: 6px 0; font-weight: 700; text-align: right; color: #111827;">#${safeShortOrderId}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Total Amount:</td>
            <td style="padding: 6px 0; font-weight: 700; text-align: right; color: #0D6B31;">${formattedTotal}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Payment Method:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: #111827; text-transform: uppercase;">
              ${paymentMethod === 'paystack' ? 'Paystack Online (Paid)' : 'WhatsApp / Bank Transfer'}
            </td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280; vertical-align: top;">Delivery Destination:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: #111827;">
              ${safeFormattedAddress}
            </td>
          </tr>
        </table>
      </div>

      ${merchantWaLink ? `
        <div style="margin: 24px 0; text-align: center;">
          <a href="${merchantWaLink}" style="background-color: #25D366; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 14px; display: inline-block;">
            Message ${safeStoreName} on WhatsApp
          </a>
        </div>
      ` : ""}

      <p style="color: #9ca3af; font-size: 12px; text-align: center; margin-top: 24px; border-top: 1px solid #f3f4f6; padding-top: 16px;">
        Powered by Vendra Fashion Commerce
      </p>
    </div>
  `;

  const text = `Order Confirmation #${shortOrderId} for ${formattedTotal}. Delivery: ${formattedAddress}. Thank you for shopping with ${storeName}!`;
  return sendEmail({ to: customerEmail, subject, html, text });
};




