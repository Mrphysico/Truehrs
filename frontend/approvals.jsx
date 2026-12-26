import React, { useState } from "react";
import {
  Inbox,
  CalendarClock,
  Flag,
  History,
  RefreshCw,
  Plus,
  ScanLine,
  TreePalm,
  ReceiptText,
  CheckCircle2,
} from "lucide-react";
import { approvalsApi as api, contractorApi } from "./api";
import { Feedback, Submit, useRemote } from "./hr";
import { Modal } from "./modal";
import "./approvals.css";

const tabs = {
  inbox: ["Inbox", Inbox],
  corrections: ["Corrections", CalendarClock],
  flags: ["Flags", Flag],
  audit: ["Audit trail", History],
};
const severity = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const categories = [
  "ATTENDANCE",
  "DUPLICATE_IDENTITY",
  "PAYROLL_BILL",
  "CONTRACT_EXPIRY",
  "MANPOWER_VARIANCE",
  "LEAVE_CONFLICT",
  "OTHER",
];
const statuses = ["OPEN", "IN_PROGRESS", "RESOLVED", "DISMISSED"];
const filters = {
  corrections: { status: ["PENDING", "APPROVED", "REJECTED"] },
  flags: { status: statuses, severity, category: categories },
  audit: { entityType: null, entityId: null, actorId: null, action: null },
};
const pretty = (v) =>
  String(v || "")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
const date = (v) =>
  v
    ? new Date(v).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "";
const options = (values) =>
  values.map((v) => (
    <option key={v} value={v}>
      {pretty(v)}
    </option>
  ));
const filled = (data) =>
  Object.fromEntries(Object.entries(data).filter(([, v]) => v !== ""));
const maker = (r) =>
  r.requestedById ??
  r.requestedBy?.id ??
  (typeof r.requestedBy === "string" ? r.requestedBy : null) ??
  r.requesterId ??
  r.createdById ??
  r.submittedById ??
  r.userId;
function FilterBar({ area, apply, values }) {
  return (
    <form
      className="apFilters"
      onSubmit={(e) => {
        e.preventDefault();
        apply(Object.fromEntries(new FormData(e.currentTarget)));
      }}
    >
      {Object.entries(filters[area]).map(([key, list]) => {
        const label =
          {
            entityType: "Entity type",
            entityId: "Entity ID",
            actorId: "Actor ID",
          }[key] || pretty(key);
        return list ? (
          <select
            key={key}
            name={key}
            aria-label={label}
            value={values[key] || ""}
            onChange={(e) => apply({ ...values, [key]: e.target.value })}
          >
            <option value="">{label} · All</option>
            {options(list)}
          </select>
        ) : (
          <input key={key} name={key} aria-label={label} placeholder={label} />
        );
      })}
      {area === "audit" && <button className="btn">Apply filters</button>}
      <button className="btn" type="reset" onClick={() => apply({})}>
        Reset
      </button>
    </form>
  );
}
function RequestForm({ people, save }) {
  const sessions = useRemote(api.sessions, []);
  return (
    <Submit
      label="Submit request"
      action={(d) => {
        if (!d.reason) throw Error("Enter a reason.");
        return save(api.submit(filled(d)), "Correction submitted.");
      }}
    >
      <label className="apWide">
        Attendance session
        {sessions.data?.length ? (
          <select name="sessionId" required defaultValue="">
            <option value="">Choose a session</option>
            {sessions.data.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} · {date(s.startsAt)}
              </option>
            ))}
          </select>
        ) : (
          <input name="sessionId" placeholder="Session ID" required />
        )}
      </label>
      <Feedback state={sessions} />
      {people && (
        <label>
          Employee
          <select name="userId">
            <option value="">Myself</option>
            {people.map((p) => (
              <option key={p.uid} value={p.uid}>
                {p.name} · {p.id}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Requested status
        <select name="requestedStatus" required defaultValue="">
          <option value="">Choose status</option>
          {options(["PRESENT", "LATE", "ABSENT", "EXCUSED"])}
        </select>
      </label>
      <label>
        Reason
        <textarea
          name="reason"
          required
          rows="4"
          placeholder="What needs to change?"
        />
      </label>
    </Submit>
  );
}
function FlagForm({ row, people, save }) {
  const [status, set] = useState(row?.status || "OPEN");
  const closing = ["RESOLVED", "DISMISSED"].includes(status);
  const due = row?.dueAt ? new Date(row.dueAt) : null;
  const local = due
    ? new Date(due.getTime() - due.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : "";
  return (
    <Submit
      label={row ? "Save changes" : "Create flag"}
      action={(d) => {
        if (!row && !d.title) throw Error("Enter a title.");
        if (closing && !d.resolutionNote)
          throw Error("Enter a resolution note.");
        const body = filled(d);
        if (d.dueAt) body.dueAt = new Date(d.dueAt).toISOString();
        if (row) {
          if (!d.ownerId && row.ownerId) body.ownerId = null;
          if (!d.dueAt && row.dueAt) body.dueAt = null;
          if (d.dueAt === local) delete body.dueAt;
        }
        return save(
          row ? api.update(row.id, body) : api.create(body),
          row ? "Flag updated." : "Flag created.",
        );
      }}
    >
      {row ? (
        <>
          <p>
            <b>{row.title}</b>
            <br />
            {row.description}
          </p>
          <label>
            Status
            <select
              name="status"
              value={status}
              onChange={(e) => set(e.target.value)}
            >
              {options(statuses)}
            </select>
          </label>
        </>
      ) : (
        <>
          <label className="apWide">
            Title
            <input name="title" required />
          </label>
          <label className="apWide">
            Description
            <textarea name="description" rows="3" required />
          </label>
          <label>
            Category
            <select name="category" defaultValue="OTHER">
              {options(categories)}
            </select>
          </label>
        </>
      )}
      <label>
        Severity
        <select name="severity" defaultValue={row?.severity || "MEDIUM"}>
          {options(severity)}
        </select>
      </label>
      <label>
        Owner
        <select name="ownerId" defaultValue={row?.ownerId || ""}>
          <option value="">Unassigned</option>
          {row?.ownerId && !people.some((p) => p.uid === row.ownerId) && (
            <option value={row.ownerId}>
              {row.owner?.name || row.ownerId}
            </option>
          )}
          {people.map((p) => (
            <option key={p.uid} value={p.uid}>
              {p.name} · {p.id}
            </option>
          ))}
        </select>
      </label>
      <label>
        Due date
        <input type="datetime-local" name="dueAt" defaultValue={local} />
      </label>
      {closing && (
        <label>
          Resolution note
          <textarea
            name="resolutionNote"
            required
            defaultValue={row?.resolutionNote}
            rows="3"
          />
        </label>
      )}
    </Submit>
  );
}
function Summary({ row: r, kind }) {
  const name = r.user?.name || r.worker?.name || r.userId;
  if (kind === "audit")
    return (
      <>
        <b>{r.action}</b>
        <p>
          {r.entityType} · {r.entityId}
        </p>
        <p>
          {r.actor?.name || r.actorId || "System"} · {date(r.createdAt)}
        </p>
        <details>
          <summary>Event details</summary>
          <pre>{JSON.stringify(r, null, 2)}</pre>
        </details>
      </>
    );
  if (kind === "flags")
    return (
      <>
        <b>{r.title}</b>
        <p>
          {pretty(r.category)} · {r.owner?.name || r.ownerId || "Unassigned"}
          {r.dueAt && " · Due " + date(r.dueAt)}
        </p>
        <p>{r.description}</p>
        {r.resolutionNote && <p>Resolution · {r.resolutionNote}</p>}
      </>
    );
  if (kind === "bills")
    return (
      <>
        <b>
          {r.contractor?.name || r.contractorId} · {r.month}/{r.year}
        </b>
        <p>
          {r.billNumber || r.id} · {r.totalAmount ?? r.netAmount}
        </p>
      </>
    );
  if (kind === "leaves")
    return (
      <>
        <b>
          {name} · {pretty(r.leaveType || r.type)}
        </b>
        <p>
          {r.fromDate?.slice(0, 10)} – {r.toDate?.slice(0, 10)}
        </p>
        <p>{r.reason}</p>
      </>
    );
  return (
    <>
      <b>
        {name} · {pretty(r.requestedStatus)}
      </b>
      <p>
        {r.session?.title || r.sessionId} ·{" "}
        {date(r.session?.startsAt || r.createdAt)}
      </p>
      <p>{r.reason}</p>
      {r.requestedBy?.name && <p>Requested by {r.requestedBy.name}</p>}
      {r.reviewNote && <p>Review · {r.reviewNote}</p>}
    </>
  );
}

function Review({ row, kind, save }) {
  return (
    <Submit
      label="Confirm decision"
      action={(d) => {
        const client = contractorApi(row.contractorId);
        const review =
          kind === "leaves"
            ? client.reviewLeave
            : kind === "bills"
              ? client.reviewBill
              : api.review;
        return save(review(row.id, filled(d)), "Review saved.");
      }}
    >
      <div className="apWide">
        <Summary row={row} kind={kind} />
      </div>
      {kind === "corrections" && (
        <p>Approval updates attendance for this session.</p>
      )}
      <label className="apWide">
        Decision
        <select name="status" defaultValue="" required>
          <option value="">Choose decision</option>
          {options(["APPROVED", "REJECTED"])}
        </select>
      </label>
      <label>
        Review note
        <textarea rows="3" maxLength={500} name="reviewNote" />
      </label>
    </Submit>
  );
}
export function Approvals({ user, people = [] }) {
  const reviewer = ["ADMIN", "MANAGER"].includes(user.role);
  const [area, setArea] = useState(reviewer ? "inbox" : "corrections");
  const [page, go] = useState(1),
    [values, setValues] = useState({}),
    [modal, show] = useState(null),
    [message, notify] = useState("");
  function apply(v) {
    setValues(v);
    go(1);
  }
  function open(a, v = {}) {
    setArea(a);
    apply(v);
    notify("");
  }
  const state = useRemote(
    async (s) => {
      if (area === "inbox") {
        const response = await api.inbox(s);
        const r = response.data ?? response;
        const groups = [
          [
            "corrections",
            "Attendance corrections",
            CalendarClock,
            r.pendingCorrections ?? r.corrections,
          ],
          ["leaves", "Leave requests", TreePalm, r.pendingLeaves ?? r.leaves],
          [
            "bills",
            "Contractor bills",
            ReceiptText,
            r.submittedBills ?? r.bills,
          ],
        ];
        const count =
          r.openFlagCount ??
          r.openFlagsCount ??
          r.openFlags ??
          r.counts?.openFlags;
        if (
          groups.some((g) => !Array.isArray(g[3])) ||
          typeof count !== "number"
        )
          throw Error("Incomplete approvals inbox response.");
        return { area, groups, count };
      }
      const r = await api.list(area, { ...values, page, limit: 15 }, s);
      if (!Array.isArray(r.data)) throw Error("Invalid list response.");
      return { ...r, area };
    },
    [area, page, values],
  );
  async function save(promise, success) {
    const result = await promise;
    show(null);
    notify(
      success ||
        (typeof result?.created === "number"
          ? result.created + " new flags created."
          : "Scan complete."),
    );
    if (!modal.row) apply({});
    else state.retry();
  }
  function rows(kind, items) {
    return items.map((row) => {
      const own = kind === "corrections" && maker(row) === user.id;
      return (
        <div className="apRow" key={row.id}>
          <div>
            <Summary kind={kind} row={row} />
          </div>
          {row.severity && (
            <span className={"apTag " + row.severity}>
              {pretty(row.severity)}
            </span>
          )}
          {row.status && (
            <span className={"apTag " + row.status}>{pretty(row.status)}</span>
          )}
          {kind === "flags" ? (
            <button
              className="btn"
              onClick={() => show({ title: "Update flag", kind, row })}
            >
              Update
            </button>
          ) : (
            reviewer &&
            kind !== "audit" &&
            (area === "inbox" || row.status === "PENDING") &&
            (own ? (
              <small>Awaiting another reviewer</small>
            ) : (
              <button
                className="btn"
                onClick={() =>
                  show({
                    title:
                      "Review " +
                      {
                        corrections: "correction",
                        bills: "bill",
                        leaves: "leave",
                      }[kind],
                    kind,
                    row,
                  })
                }
              >
                Review
              </button>
            ))
          )}
        </div>
      );
    });
  }
  const data = state.data?.area === area ? state.data : null;
  const pages = data?.pagination?.totalPages || 1;
  return (
    <div className="ap">
      <div className="heading">
        <div>
          <h1>{reviewer ? "Approvals" : "Attendance corrections"}</h1>
          <p>
            {reviewer
              ? "Review workforce requests and track exceptions."
              : "Request a change to your attendance and track its status."}
          </p>
        </div>
        <div className="apTools">
          <button
            className="btn"
            aria-label="Refresh approvals"
            onClick={() => {
              notify("");
              state.retry();
            }}
          >
            <RefreshCw />
          </button>
          {area === "flags" ? (
            <>
              <button
                className="btn"
                onClick={() =>
                  show({ title: "Scan for exceptions", kind: "scan" })
                }
              >
                <ScanLine />
                Auto-scan
              </button>
              <button
                className="btn primary"
                onClick={() => show({ title: "New flag", kind: "flags" })}
              >
                <Plus />
                New flag
              </button>
            </>
          ) : (
            area !== "audit" && (
              <button
                className="btn primary"
                onClick={() =>
                  show({ title: "New correction", kind: "corrections" })
                }
              >
                <Plus />
                New correction
              </button>
            )
          )}
        </div>
      </div>
      {reviewer && (
        <div className="apTabs">
          {Object.entries(tabs).map(([a, [name, Icon]]) => (
            <button key={a} aria-pressed={area === a} onClick={() => open(a)}>
              <Icon />
              {name}
            </button>
          ))}
        </div>
      )}
      {message && (
        <p className="apSuccess" role="status">
          <CheckCircle2 />
          {message}
        </p>
      )}
      {area !== "inbox" && (
        <FilterBar key={area} area={area} values={values} apply={apply} />
      )}
      <Feedback state={state} />
      {data?.groups && (
        <>
          <div className="apStats">
            {data.groups.map(([key, title, Icon, items]) => (
              <a className="panel" href={"#queue-" + key} key={key}>
                <Icon />
                <b>{items.length}</b>
                {title}
              </a>
            ))}
            <button
              className="panel"
              onClick={() => open("flags", { status: "OPEN" })}
            >
              <Flag />
              <b>{data.count}</b>Open flags
            </button>
          </div>
          {data.groups.map(([key, title, Icon, items]) => (
            <section className="panel" id={"queue-" + key} key={key}>
              <h2>
                <Icon />
                {title}
              </h2>
              {items.length ? (
                rows(key, items)
              ) : (
                <p className="apEmpty">Nothing awaiting review.</p>
              )}
            </section>
          ))}
        </>
      )}
      {data?.data && (
        <section className="panel">
          {data.data.length ? (
            rows(area, data.data)
          ) : (
            <p className="apEmpty">No matching records.</p>
          )}
          <div className="apPager">
            <span>
              Page {page} of {pages}
            </span>
            <button
              className="btn"
              disabled={page <= 1}
              onClick={() => go(page - 1)}
            >
              Previous
            </button>
            <button
              className="btn"
              disabled={page >= pages}
              onClick={() => go(page + 1)}
            >
              Next
            </button>
          </div>
        </section>
      )}
      {modal && (
        <Modal title={modal.title} close={() => show(null)}>
          {modal.kind === "scan" ? (
            <Submit label="Run scan" action={() => save(api.scan())}>
              <p>
                Check for expired contracts and those expiring within 30 days,
                manpower variances and leave conflicts. Existing flags won’t be
                duplicated.
              </p>
            </Submit>
          ) : modal.kind === "flags" ? (
            <FlagForm row={modal.row} people={people} save={save} />
          ) : modal.row ? (
            <Review {...modal} save={save} />
          ) : (
            <RequestForm people={reviewer ? people : null} save={save} />
          )}
        </Modal>
      )}
    </div>
  );
}
