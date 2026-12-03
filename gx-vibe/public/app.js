const $ = (s) => document.querySelector(s);
let adminReportFilter = "all";
document.querySelectorAll(".report-filter").forEach((button) => {
  button.addEventListener("click", () => {
    adminReportFilter = button.dataset.status;

    document.querySelectorAll(".report-filter").forEach((filter) => {
      filter.classList.toggle("active", filter === button);
    });

    loadAdminReports();
  });
});
const views = {
  home: $("#homeView"),
  watch: $("#watchView"),
  studio: $("#studioView"),
  upload: $("#uploadView"),
  admin: $("#adminView")
};
let authMode = "register";
let currentUser = null;

const adminTab = document.querySelector('.tab[data-view="admin"]');

// Hide the Admin tab until the server confirms the user is an administrator.
if (adminTab) {
  adminTab.classList.add("hidden");
}
function showView(name) {
  // Client-side visibility guard. Server routes must still enforce admin access.
  if (name === "admin" && currentUser?.is_admin !== true) {
    name = "home";
  }

  Object.entries(views).forEach(([key, view]) => {
    view.classList.toggle("hidden", key !== name);
  });

  document.querySelectorAll(".tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === name);
  });

  if (name === "watch") {
    loadVideos($("#watchFeed"));
  }

  if (name === "admin") {
    loadAdminReports();
  }
}
document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>showView(b.dataset.view)));
const dialog=$("#authDialog");
$("#openAuth").addEventListener("click",()=>dialog.showModal());
$("#closeAuth").addEventListener("click",()=>dialog.close());
function setAuthMode(mode){authMode=mode;$("#authTitle").textContent=mode==="register"?"Create your account":"Welcome back";$("#registerFields").classList.toggle("hidden",mode==="login");$("#loginLabel").classList.toggle("hidden",mode!=="login");$("#authSubmit").textContent=mode==="register"?"Create account":"Sign in";$("#toggleAuth").textContent=mode==="register"?"Already have an account? Sign in":"Need an account? Register";}
$("#toggleAuth").addEventListener("click",()=>setAuthMode(authMode==="register"?"login":"register"));
async function api(url, options = {}) {
  const r = await fetch(url, {
    credentials: "same-origin",
    ...options
  });

  const data = await r.json().catch(() => ({}));

  if (!r.ok) {
    throw new Error(
      `HTTP ${r.status}: ${data.error || "Request failed"}`
    );
  }

  return data;
}

$("#authForm").addEventListener("submit", async e => {
  e.preventDefault();

  const f = new FormData(e.currentTarget);
  const body = Object.fromEntries(f.entries());
  const endpoint = authMode === "register"
    ? "/api/auth/register"
    : "/api/auth/login";

  $("#authMessage").textContent = "Please wait…";

  try {
    const data = await api(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    currentUser = data.user || null;

    if (adminTab) {
      adminTab.classList.toggle("hidden", currentUser?.is_admin !== true);
    }

    $("#authMessage").textContent = "Signed in successfully.";
    $("#openAuth").textContent = "Account";

    setTimeout(() => dialog.close(), 500);
  } catch (err) {
    $("#authMessage").textContent = err.message;
  }
});
function videoCard(v) {
  const card = document.createElement("article");
card.className = "video-card gx-watch-card";


    // Video stage
  const videoStage = document.createElement("div");
  videoStage.className = "gx-watch-stage";
  videoStage.style.position = "relative";
  videoStage.style.overflow = "hidden";

const video = document.createElement("video");
video.className = "gx-watch-video";
video.controls = true;
video.preload = "metadata";
video.playsInline = true;
video.setAttribute("playsinline", "");
video.muted = true;  // allows autoplay on most mobile browsers
video.loop = true;
video.src = v.storage_url;
videoStage.append(video); // Required: puts the video inside the stage
const soundButton = document.createElement("button");
soundButton.className = "gx-watch-sound";
soundButton.type = "button";
soundButton.textContent = "🔇";
soundButton.setAttribute("aria-label", "Turn sound on");

soundButton.addEventListener("click", async (event) => {
  event.stopPropagation();

  video.muted = !video.muted;
  soundButton.textContent = video.muted ? "🔇" : "🔊";
  soundButton.setAttribute(
    "aria-label",
    video.muted ? "Turn sound on" : "Mute sound"
  );

  if (!video.muted) {
    try {
      await video.play();
    } catch (error) {
      console.error("Video playback failed:", error);
    }
  }
});

videoStage.append(soundButton);

// Creator details overlay
const creatorOverlay = document.createElement("div");
creatorOverlay.className = "gx-watch-creator";
creatorOverlay.style.cssText = `
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 12px;
  z-index: 10;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 12px;
  color: white;
  background: linear-gradient(transparent, rgba(0,0,0,.75));
  text-shadow: 0 1px 5px black;
  pointer-events: none;
`;

const creatorName = document.createElement("strong");
creatorName.className = "gx-watch-creator-name";
creatorName.textContent = v.display_name || v.username || "GX Vibe creator";

const creatorHandle = document.createElement("span");
creatorHandle.className = "gx-watch-creator-handle";
creatorHandle.textContent = v.username ? `@${v.username}` : "";

const creatorCaption = document.createElement("p");
creatorCaption.className = "gx-watch-caption";
creatorCaption.textContent = v.description || v.title || "";

creatorOverlay.append(creatorName, creatorHandle, creatorCaption);
videoStage.append(creatorOverlay);

  // Video information
  const info = document.createElement("div");
  info.className = "video-info";

  const title = document.createElement("h3");
  title.textContent = v.title || "Untitled video";

  const description = document.createElement("p");
  description.textContent = v.description || "";

  info.append(title, description);

  // Likes
  const likeButton = document.createElement("button");
  likeButton.type = "button";
  likeButton.textContent =
    `${v.liked ? "♥" : "♡"} ${v.like_count || 0}`;

  likeButton.addEventListener("click", async () => {
    likeButton.disabled = true;

    try {
      const result = await api(`/api/videos/${v.id}/like`, {
        method: "POST"
      });

      v.liked = result.liked;
      v.like_count = result.like_count ?? v.like_count;

      likeButton.textContent =
        `${v.liked ? "♥" : "♡"} ${v.like_count}`;
    } catch (err) {
      alert(err.message);
    } finally {
      likeButton.disabled = false;
    }
  });

  // GX Watch action rail
const actionRail = document.createElement("div");
actionRail.className = "gx-watch-action-rail";

// Reuse the existing working like button
actionRail.append(likeButton);

// Jump to this video's comments
const commentsJumpButton = document.createElement("button");
commentsJumpButton.type = "button";
commentsJumpButton.textContent = "💬 Comments";
commentsJumpButton.addEventListener("click", () => {
  commentsSection.scrollIntoView({
    behavior: "smooth",
    block: "start"
  });
});
actionRail.append(commentsJumpButton);

// Share this video
const shareButton = document.createElement("button");
shareButton.type = "button";
shareButton.textContent = "↗ Share";

shareButton.addEventListener("click", async () => {
  const shareData = {
    title: v.title || "GX Vibe video",
    text: v.description || "",
    url: window.location.href
  };

  try {
    if (navigator.share) {
      await navigator.share(shareData);
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(shareData.url);
      alert("Link copied.");
    } else {
      prompt("Copy this page link:", shareData.url);
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      alert("Could not share this video.");
    }
  }
});

actionRail.append(shareButton);
videoStage.append(actionRail);

  // Comments section
  const commentsSection = document.createElement("section");
  commentsSection.className = "comments-section";

  const commentsTitle = document.createElement("h4");
  commentsTitle.textContent = "Comments";

  const commentsList = document.createElement("div");
  commentsList.className = "comments-list";

  // Comment form
  const commentForm = document.createElement("form");

  const commentInput = document.createElement("input");
  commentInput.type = "text";
  commentInput.placeholder = "Write a comment...";
  commentInput.maxLength = 1000;
  commentInput.required = true;

  const commentButton = document.createElement("button");
  commentButton.type = "submit";
  commentButton.textContent = "Post";

  commentForm.append(commentInput, commentButton);

  // Load comments
  async function loadComments() {
    commentsList.textContent = "Loading comments...";

    try {
      const data = await api(`/api/videos/${v.id}/comments`);

      commentsList.innerHTML = "";

      if (!data.comments || data.comments.length === 0) {
        commentsList.textContent = "No comments yet.";
        return;
      }

      data.comments.forEach((c) => {
        const item = document.createElement("div");
        item.className = "comment-item";

        const author = document.createElement("strong");
        author.textContent = c.username || "User";

        const content = document.createElement("p");
        content.textContent = c.content;

        item.append(author, content);

        // Delete own comment
        if (c.is_mine) {
          const deleteButton = document.createElement("button");
          deleteButton.type = "button";
          deleteButton.textContent = "Delete";

          deleteButton.addEventListener("click", async () => {
            if (!confirm("Delete this comment?")) return;

            deleteButton.disabled = true;

            try {
              await api(`/api/comments/${c.id}`, {
                method: "DELETE"
              });

              await loadComments();
            } catch (err) {
              alert(err.message);
            } finally {
              deleteButton.disabled = false;
            }
          });

          item.append(deleteButton);
        } else {
          // Report comment
          const reportSelect = document.createElement("select");

          [
            "Spam",
            "Harassment or bullying",
            "Inappropriate content",
            "Other"
          ].forEach((reason) => {
            const option = document.createElement("option");
            option.value = reason;
            option.textContent = reason;
            reportSelect.append(option);
          });

          const reportButton = document.createElement("button");
          reportButton.type = "button";
          reportButton.textContent = "Report";

          reportButton.addEventListener("click", async () => {
            reportButton.disabled = true;

            try {
              await api(`/api/comments/${c.id}/report`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json"
                },
                body: JSON.stringify({
                  reason: reportSelect.value
                })
              });

              alert("Comment reported successfully.");
            } catch (err) {
              alert(err.message);
            } finally {
              reportButton.disabled = false;
            }
          });

          item.append(reportSelect, reportButton);
        }

        commentsList.append(item);
      });
    } catch (err) {
      commentsList.textContent = err.message;
    }
  }

  // Post comment
  commentForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const content = commentInput.value.trim();
    if (!content) return;

    commentButton.disabled = true;

    try {
      await api(`/api/videos/${v.id}/comments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ content })
      });

      commentInput.value = "";
      await loadComments();
    } catch (err) {
      alert(err.message);
    } finally {
      commentButton.disabled = false;
    }
  });

  commentsSection.append(
    commentsTitle,
    commentsList,
    commentForm
  );

  loadComments();

  card.append(videoStage, info, commentsSection);

  return card;
}
const videoObservers = new WeakMap();

async function loadVideos(target) {
  if (!target) return;

  // Disconnect only this feed's previous observer.
  const previousObserver = videoObservers.get(target);

  if (previousObserver) {
    previousObserver.disconnect();
    videoObservers.delete(target);
  }

  // Stop the old videos before rebuilding this feed.
  target.querySelectorAll("video").forEach((video) => {
    video.pause();
    video.removeAttribute("src");
    video.load();
  });

  target.innerHTML = "";

  try {
    const data = await api("/api/videos");

    if (!data.videos || data.videos.length === 0) {
      target.innerHTML = `
        <div class="empty">
          <div class="empty-icon">▶</div>
          <h3>No videos yet</h3>
          <p>Be the first to share a video.</p>
        </div>
      `;
      return;
    }

    // Build the feed.
    data.videos.slice(0, 3).forEach((v) => {
  target.append(videoCard(v));
});

    const videos = [...target.querySelectorAll("video")];

    // Each feed gets its own observer.
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const video = entry.target;

        if (
          entry.isIntersecting &&
          entry.intersectionRatio >= 0.75 &&
          !target.closest(".hidden")
        ) {
          // Pause other videos in this feed.
          videos.forEach((otherVideo) => {
            if (otherVideo !== video) {
              otherVideo.pause();
            }
          });

          video.play().catch(() => {
            // Browser may block autoplay.
          });
        } else {
          video.pause();
        }
      });
    }, {
      threshold: [0, 0.75, 1]
    });

    videoObservers.set(target, observer);

    videos.forEach((video) => {
      observer.observe(video);
    });

  } catch (error) {
    target.innerHTML = `
      <div class="empty">
        ${error.message}
      </div>
    `;
  }
}
async function loadAdminReports() {
  const container = $("#adminReports");
  container.textContent = "Loading reports...";

  try {
    const data = await api("/api/admin/comment-reports");
const reports = data.reports || [];

$("#reportCountAll").textContent = reports.length;

$("#reportCountPending").textContent =
  reports.filter((r) => r.status === "pending").length;

$("#reportCountDismissed").textContent =
  reports.filter((r) => r.status === "dismissed").length;

$("#reportCountRemoved").textContent =
  reports.filter((r) => r.status === "removed").length;

    container.innerHTML = "";

    if (!data.reports || data.reports.length === 0) {
      container.textContent = "No reports found.";
      return;
    }

    const filteredReports = data.reports.filter((report) => {
  return adminReportFilter === "all" || report.status === adminReportFilter;
});

filteredReports.forEach((report) => {
      const item = document.createElement("div");
      item.className = "panel";

      const heading = document.createElement("h4");
      heading.textContent = `Report #${report.report_id}`;

      const comment = document.createElement("p");
      comment.textContent = `Comment: ${report.comment_content || "[Comment removed]"}`;

      const reason = document.createElement("p");
      reason.textContent = `Reason: ${report.reason}`;

      const author = document.createElement("p");
      author.textContent = `Comment author: ${report.comment_author || "Unavailable"}`;

      const reporter = document.createElement("p");
      reporter.textContent = `Reported by: ${report.reporter_username}`;

      const status = document.createElement("p");
      status.textContent = `Status: ${report.status}`;
if (report.status === "pending") {
  const dismissButton = document.createElement("button");
  dismissButton.type = "button";
  dismissButton.textContent = "Dismiss report";

  dismissButton.addEventListener("click", async () => {
    if (!confirm("Dismiss this report?")) return;

    dismissButton.disabled = true;

    try {
      await api(`/api/admin/comment-reports/${report.report_id}/dismiss`, {
        method: "POST"
      });

      await loadAdminReports();
    } catch (err) {
      alert(err.message);
    } finally {
      dismissButton.disabled = false;
    }
  });

  item.append(dismissButton);
}
const removeButton = document.createElement("button");
removeButton.type = "button";
removeButton.textContent = "Remove Comment";

removeButton.addEventListener("click", async () => {
  if (!confirm("Permanently remove this reported comment?")) return;

  removeButton.disabled = true;

  try {
    await api(`/api/admin/comment-reports/${report.report_id}/remove-comment`, {
      method: "POST"
    });

    await loadAdminReports();
  } catch (err) {
    alert(err.message);
  } finally {
    removeButton.disabled = false;
  }
});

item.append(removeButton);
      item.append(
        heading,
        comment,
        reason,
        author,
        reporter,
        status
      );

      container.append(item);
    });
  } catch (err) {
    container.textContent = err.message;
  }
}
const warningForm = $("#warningForm");

if (warningForm) {
  warningForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const userId = Number($("#warningUserId").value);
    const reason = $("#warningReason").value.trim();
    const message = $("#warningMessage");
    const button = warningForm.querySelector('button[type="submit"]');

    if (!Number.isSafeInteger(userId) || userId <= 0 || !reason) {
      message.textContent = "Enter a valid user ID and warning reason.";
      return;
    }

    if (!confirm("Issue this warning to the selected user?")) {
      return;
    }

    button.disabled = true;
    message.textContent = "Submitting warning...";

    try {
      const result = await api(`/api/admin/users/${userId}/warn`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json"
  },
  body: JSON.stringify({ reason })
});

      message.textContent =
        result.message || "Warning issued successfully.";

      warningForm.reset();
    } catch (err) {
      message.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  });
}
async function loadAdminWarnings() {
  const container = $("#adminWarnings");

  if (!container) return;

  container.textContent = "Loading warnings...";

  try {
    const data = await api("/api/admin/user-warnings");
    const warnings = data.warnings || [];

    container.innerHTML = "";

    if (warnings.length === 0) {
      container.textContent = "No warnings have been issued yet.";
      return;
    }

    warnings.forEach((warning) => {
      const card = document.createElement("div");
      card.className = "report-card";

      const user = document.createElement("p");
      user.textContent = `User: ${warning.warned_username} (ID: ${warning.user_id})`;

      const reason = document.createElement("p");
      reason.textContent = `Reason: ${warning.reason}`;

      const admin = document.createElement("p");
      admin.textContent = `Issued by: ${warning.admin_username}`;

      const date = document.createElement("p");
      date.textContent = `Date: ${new Date(warning.created_at).toLocaleString()}`;

      card.append(user, reason, admin, date);
      container.appendChild(card);
    });
  } catch (err) {
    container.textContent = err.message;
  }
}

loadAdminWarnings();
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };

    return entities[char];
  });
}
async function loadAuditLogs() {
  const container = document.getElementById("adminAuditLogs");

  container.textContent = "Loading audit logs...";

  const params = new URLSearchParams();

  const actionType =
    document.getElementById("auditActionFilter").value;

  const adminUsername =
    document.getElementById("auditAdminFilter").value.trim();

  const targetUsername =
    document.getElementById("auditTargetFilter").value.trim();

  const fromDate =
    document.getElementById("auditFromDate").value;

  const toDate =
    document.getElementById("auditToDate").value;

  if (actionType) params.set("actionType", actionType);
  if (adminUsername) params.set("adminUsername", adminUsername);
  if (targetUsername) params.set("targetUsername", targetUsername);
  if (fromDate) params.set("fromDate", fromDate);
  if (toDate) params.set("toDate", toDate);

  try {
    const query = params.toString();

    const data = await api(
      `/api/admin/audit-logs${query ? `?${query}` : ""}`
    );

    if (!data.logs || !data.logs.length) {
      container.textContent = "No matching audit records found.";
      return;
    }

    container.innerHTML = data.logs.map(log => `
      <div class="panel">
        <h4>${escapeHtml(log.action_type)}</h4>

        <p>
          <strong>Admin:</strong>
          ${escapeHtml(log.admin_username || "Unknown")}
        </p>

        <p>
          <strong>Target:</strong>
          ${escapeHtml(log.target_username || "Deleted user")}
        </p>

        <p>
          <strong>Reason:</strong>
          ${escapeHtml(log.reason || "No reason provided")}
        </p>

        <p>
          <strong>Details:</strong>
          <pre>${escapeHtml(JSON.stringify(log.details || {}, null, 2))}</pre>
        </p>

        <p>
          <strong>Date:</strong>
          ${escapeHtml(new Date(log.created_at).toLocaleString())}
        </p>
      </div>
    `).join("");
  } catch (e) {
    container.textContent = e.message || "Could not load audit logs.";
  }
}document.getElementById("loadAuditLogs")
  .addEventListener("click", loadAuditLogs);
document.getElementById("resetAuditFilters")
  .addEventListener("click", () => {
    document.getElementById("auditActionFilter").value = "";
    document.getElementById("auditAdminFilter").value = "";
    document.getElementById("auditTargetFilter").value = "";
    document.getElementById("auditFromDate").value = "";
    document.getElementById("auditToDate").value = "";

    loadAuditLogs();
  });
document.getElementById("exportAuditLogs")
  .addEventListener("click", async () => {
    const params = new URLSearchParams();

    const actionType =
      document.getElementById("auditActionFilter").value;

    const adminUsername =
      document.getElementById("auditAdminFilter").value.trim();

    const targetUsername =
      document.getElementById("auditTargetFilter").value.trim();

    const fromDate =
      document.getElementById("auditFromDate").value;

    const toDate =
      document.getElementById("auditToDate").value;

    if (actionType) params.set("actionType", actionType);
    if (adminUsername) params.set("adminUsername", adminUsername);
    if (targetUsername) params.set("targetUsername", targetUsername);
    if (fromDate) params.set("fromDate", fromDate);
    if (toDate) params.set("toDate", toDate);

    const query = params.toString();

    const exportUrl =
      `/api/admin/audit-logs/export${query ? `?${query}` : ""}`;

    try {
      const response = await fetch(exportUrl, {
        credentials: "include"
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Export failed.");
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);

      const link = document.createElement("a");
      link.href = url;
      link.download = "gx-vibe-audit-logs.csv";

      document.body.appendChild(link);
      link.click();
      link.remove();

      URL.revokeObjectURL(url);
    } catch (e) {
      alert(e.message || "Could not export audit logs.");
    }
  });
async function loadSuspensionHistory(userId) {
  const box = $("#suspensionHistory");
  const suspendButton = $("#suspensionForm button[type='submit']");
  const unsuspendButton = $("#unsuspendButton");

  box.innerHTML = "<p>Loading suspension history...</p>";

  try {
    const result = await api(`/api/admin/users/${userId}/suspensions`);

    box.innerHTML = "";

    const active = result.suspensions.find(
      s => !s.revoked_at && (!s.expires_at || new Date(s.expires_at) > new Date())
    );

    unsuspendButton.classList.toggle("hidden", !active);
    suspendButton.disabled = !!active;

    if (!result.suspensions.length) {
      box.innerHTML = "<p>No suspension history.</p>";
      return;
    }

    result.suspensions.forEach(s => {
      const item = document.createElement("div");
      item.className = "panel";

      const status = s.revoked_at
        ? "Revoked"
        : s.expires_at && new Date(s.expires_at) <= new Date()
          ? "Expired"
          : "Active";

      item.innerHTML = `
        <p><strong>Status:</strong> ${status}</p>
        <p><strong>Reason:</strong> ${escapeHtml(s.reason)}</p>
        <p><strong>Issued by:</strong> ${escapeHtml(s.issued_by)}</p>
        <p><strong>Issued:</strong> ${new Date(s.suspended_at).toLocaleString()}</p>
        <p><strong>Expires:</strong> ${s.expires_at ? new Date(s.expires_at).toLocaleString() : "Never"}</p>
        ${s.revoked_at ? `<p><strong>Revoked:</strong> ${new Date(s.revoked_at).toLocaleString()}</p>` : ""}
        ${s.revoked_by_username ? `<p><strong>Revoked by:</strong> ${escapeHtml(s.revoked_by_username)}</p>` : ""}
      `;

      box.appendChild(item);
    });
  } catch (error) {
    box.innerHTML = "<p>Could not load suspension history.</p>";
  }
}
async function loadModerationProfile(userId) {
  const container = $("#moderationProfile");
$("#suspensionUserId").value = userId;
$("#suspensionReason").value = "";
$("#suspensionExpiry").value = "";
$("#suspensionMessage").textContent = "";

loadSuspensionHistory(userId);

  container.textContent = "Loading moderation profile...";

  try {
    const data = await api(`/api/admin/users/${userId}/moderation`);

    container.innerHTML = "";

    const heading = document.createElement("h4");
    heading.textContent =
      `${data.user.username} (ID: ${data.user.id})`;

    const warningHeading = document.createElement("h4");
    warningHeading.textContent =
      `Warnings (${data.warnings.length})`;

    container.append(heading, warningHeading);

    if (data.warnings.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = "No warnings recorded.";
      container.appendChild(empty);
    }

    data.warnings.forEach((warning) => {
      const card = document.createElement("div");
      card.className = "report-card";

      const reason = document.createElement("p");
      reason.textContent = `Reason: ${warning.reason}`;

      const admin = document.createElement("p");
      admin.textContent = `Issued by: ${warning.admin_username}`;

      const date = document.createElement("p");
      date.textContent =
        `Date: ${new Date(warning.created_at).toLocaleString()}`;

      card.append(reason, admin, date);
      container.appendChild(card);
    });

    const reportHeading = document.createElement("h4");
    reportHeading.textContent =
      `Reported Comments (${data.reports.length})`;

    container.appendChild(reportHeading);

    if (data.reports.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = "No reports found.";
      container.appendChild(empty);
    }

    data.reports.forEach((report) => {
      const card = document.createElement("div");
      card.className = "report-card";

      const comment = document.createElement("p");
      comment.textContent =
        `Comment: ${report.comment_content || "[Comment unavailable]"}`;

      const reason = document.createElement("p");
      reason.textContent = `Report reason: ${report.reason}`;

      const status = document.createElement("p");
      status.textContent = `Status: ${report.status}`;

      const date = document.createElement("p");
      date.textContent =
        `Date: ${new Date(report.created_at).toLocaleString()}`;

      card.append(comment, reason, status, date);
      container.appendChild(card);
    });
  } catch (err) {
    container.textContent = err.message;
  }
}
const adminUserSearchForm = $("#adminUserSearchForm");

if (adminUserSearchForm) {
  adminUserSearchForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const query = $("#adminUserSearch").value.trim();
    const results = $("#adminUserSearchResults");

    results.textContent = "Searching users...";

    try {
      const data = await api(
        `/api/admin/users/search?q=${encodeURIComponent(query)}`
      );

      results.innerHTML = "";

      if (!data.users.length) {
        results.textContent = "No users found.";
        return;
      }

      data.users.forEach((user) => {
        const card = document.createElement("div");
        card.className = "report-card";

        const details = document.createElement("p");
        details.textContent =
          `${user.username} (${user.display_name || user.username}) · ID: ${user.id}`;

        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "View Moderation Profile";

        button.addEventListener("click", () => {
          loadModerationProfile(user.id);
        });

        card.append(details, button);
        results.appendChild(card);
      });
    } catch (err) {
      results.textContent = err.message;
    }
  });
}
const suspensionForm = $("#suspensionForm");

if (suspensionForm) {
  suspensionForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const userId = $("#suspensionUserId").value;
    const reason = $("#suspensionReason").value.trim();
    const expiry = $("#suspensionExpiry").value;
    const message = $("#suspensionMessage");

    if (!userId || !reason) {
      message.textContent = "Select a user and enter a reason.";
      return;
    }
const adminPassword = prompt("Enter your administrator password to verify:");

if (!adminPassword) {
  return;
}

try {
  await api("/api/admin/verify", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      password: adminPassword
    })
  });
} catch (err) {
  message.textContent = err.message;
  return;
}
if (!confirm("Are you sure you want to suspend this user's account?")) {
  return;
}
const submitButton = suspensionForm.querySelector('button[type="submit"]');
submitButton.disabled = true;

    const payload = {
      reason,
      expiresAt: expiry ? new Date(expiry).toISOString() : null
    };

    message.textContent = "Submitting suspension...";

    try {
      const result = await api(`/api/admin/users/${userId}/suspend`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      message.textContent = result.message;
      await loadSuspensionHistory(userId);
    } catch (err) {
  message.textContent = err.message;
} finally {
  submitButton.disabled = false;
}
  });
}
const unsuspendButton = $("#unsuspendButton");

if (unsuspendButton) {
  unsuspendButton.addEventListener("click", async () => {
    const userId = $("#suspensionUserId").value;
    const message = $("#suspensionMessage");

    if (!userId) {
      message.textContent = "Select a user first.";
      return;
    }

    if (!confirm("Revoke this user's active suspension?")) {
      return;
    }

    unsuspendButton.disabled = true;
    message.textContent = "Revoking suspension...";

    try {
      const result = await api(`/api/admin/users/${userId}/unsuspend`, {
        method: "POST"
      });

      message.textContent = result.message;

      await loadSuspensionHistory(userId);
    } catch (err) {
      message.textContent = err.message;
    } finally {
      unsuspendButton.disabled = false;
    }
  });
}
loadVideos($("#videoFeed"));
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js").catch(()=>{}));

const loadAuditLogsBtn = $("#loadAuditLogsBtn");

if (loadAuditLogsBtn) {
  loadAuditLogsBtn.addEventListener("click", async () => {
    const container = $("#auditLogsContainer");
    const message = $("#auditLogsMessage");

    const adminPassword = prompt(
      "Enter your administrator password to verify your identity:"
    );

    if (!adminPassword) {
      message.textContent = "Verification cancelled.";
      return;
    }

    container.textContent = "";
    message.textContent = "Verifying administrator...";

    try {
      await api("/api/admin/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          password: adminPassword
        })
      });

      message.textContent = "Verified. Loading audit logs...";

      const data = await api("/api/admin/audit-logs?limit=50");

      if (!data.logs || data.logs.length === 0) {
        message.textContent = "No audit logs found.";
        return;
      }

      message.textContent = `${data.logs.length} audit log entries loaded.`;

      for (const log of data.logs) {
        const card = document.createElement("div");
        card.className = "panel";

        const heading = document.createElement("h4");
        heading.textContent = `Action: ${log.action_type || "Unknown"}`;

        const admin = document.createElement("p");
        admin.textContent = `Admin: ${log.admin_username || "Unknown"}`;

        const target = document.createElement("p");
        target.textContent = `Target user: ${log.target_username || "N/A"}`;

        const reason = document.createElement("p");
        reason.textContent = `Reason: ${log.reason || "None"}`;

        const date = document.createElement("p");
        date.textContent = `Date: ${
          log.created_at
            ? new Date(log.created_at).toLocaleString()
            : "Unknown"
        }`;

        const details = document.createElement("pre");
        details.textContent = log.details
          ? JSON.stringify(log.details, null, 2)
          : "No additional details.";

        card.append(heading, admin, target, reason, date, details);
        container.appendChild(card);
      }
    } catch (error) {
      message.textContent = error.message || "Failed to load audit logs.";
    }
  });
}
showView("watch");