import React, { useState } from "react";
import {
  ArrowLeft,
  Building2,
  LayoutDashboard,
  HardHat,
  CalendarDays,
  CalendarClock,
  Wallet,
  ReceiptText,
  PanelLeft,
  ChevronRight,
  RefreshCw,
  Plus,
  UserCircle,
  Users,
  UserCheck,
  ClipboardCheck,
  Trash2,
  Pencil,
  Send,
  Check,
} from "lucide-react";
import { api, contractorApi } from "./api";
import { Account, Feedback, Submit, useRemote } from "./hr";
import { Modal } from "./modal";
import { Approvals } from "./approvals";
import {
  Header,
  Grid,
  Person,
  SearchBox,
  Details,
  Export,
  Badge,
  pretty,
  period,
  monthName,
  money,
  date,
  matches,
} from "./payroll";
import "./contractor.css";

const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(
    new Date(),
  );
const tabs = {
  Overview: LayoutDashboard,
  Workers: HardHat,
  "Shift rosters": CalendarDays,
  "Leave requests": CalendarClock,
  "Wage rates": Wallet,
  Bills: ReceiptText,
};
function Field({
  name,
  label,
  type = "text",
  value,
  optional = false,
  ...props
}) {
  return (
    <label>
      {label}
      <input
        type={type}
        name={name}
        required={!optional}
        defaultValue={value ?? ""}
        {...(type === "number" ? { min: 0, step: "0.01" } : {})}
        {...props}
      />
    </label>
  );
}
function Note({ name = "notes", label = "Notes", value }) {
  return (
    <label className="wide">
      {label}
      <textarea
        rows={3}
        name={name}
        maxLength={500}
        defaultValue={value || ""}
      />
    </label>
  );
}
function Pick({
  label,
  name,
  items,
  value,
  set,
  placeholder = "Unassigned",
  required = false,
}) {
  return (
    <label>
      {label}
      <select
        name={name}
        value={value}
        onChange={(e) => set(e.target.value)}
        required={required}
      >
        <option value="">{placeholder}</option>
        {items.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name} · {x.employeeCode || x.code}
          </option>
        ))}
      </select>
    </label>
  );
}
function Add({ children, onClick, disabled }) {
  return (
    <button className="btn primary" onClick={onClick} disabled={disabled}>
      <Plus />
      {children}
    </button>
  );
}
export function ContractorPortal({ user, back }) {
  const reviewer = user.role !== "CONTRACTOR";
  const choices = useRemote(
    (s) => api.list("contractors", "", s),
    [],
    reviewer,
  );
  const [selected, choose] = useState(""),
    [tab, go] = useState("Overview"),
    [nav, toggle] = useState(false),
    [account, show] = useState(false);
  const id = reviewer ? selected || choices.data?.[0]?.id : "";
  function open(name) {
    go(name);
    toggle(false);
  }
  return (
    <div className={"app contractor " + (nav ? "toggle" : "")}>
      {nav && (
        <button
          className="shade"
          aria-label="Close menu"
          onClick={() => toggle(false)}
        />
      )}
      <aside>
        <div className="logo">
          <svg width="35" height="36" viewBox="0 0 36 36">
            <path fill="#0d9488" d="M1 7Q1 3 5 3H35L30 12H1Z" />
            <path fill="#0b766c" d="M12 14H23L17 33H7Z" />
            <path fill="#4ac8ad" d="M25 14H31L27 24H22Z" />
          </svg>
          Truehrs
        </div>
        {reviewer ? (
          <button className="company" onClick={back}>
            <ArrowLeft />
            Back to HR
          </button>
        ) : (
          <div className="company">
            <i>
              <Building2 />
            </i>
            Contractor portal
          </div>
        )}
        <nav>
          {Object.entries(tabs).map(([name, Icon], i) => (
            <React.Fragment key={name}>
              {(i === 0 || i === 4) && (
                <small>{i === 0 ? "Workforce" : "Wages & billing"}</small>
              )}
              <button
                className={tab === name ? "chosen" : ""}
                onClick={() => open(name)}
              >
                <Icon />
                {name}
              </button>
            </React.Fragment>
          ))}
          {!reviewer && (
            <button
              className={tab === "Corrections" ? "chosen" : ""}
              onClick={() => open("Corrections")}
            >
              <ClipboardCheck />
              Corrections
            </button>
          )}
        </nav>
        <footer>
          <button className="account" onClick={() => show(true)}>
            <UserCircle />
            <div>
              <b>{user.name}</b>
              <span>{pretty(user.role)}</span>
            </div>
          </button>
        </footer>
      </aside>
      <main>
        <header className="top">
          <button aria-label="Toggle navigation" onClick={() => toggle(!nav)}>
            <PanelLeft />
          </button>
          <span>Contractor portal</span>
          <ChevronRight />
          <b>{tab}</b>
          <button
            className="profileBtn"
            aria-label="Account"
            onClick={() => show(true)}
          >
            <UserCircle />
          </button>
        </header>
        <article className="pay">
          <Feedback state={choices} />
          {reviewer && choices.data && !id && (
            <p>Create a contractor in HR to open this workspace.</p>
          )}
          {tab === "Corrections" ? (
            <Approvals user={user} />
          ) : (
            (!reviewer || id) && (
              <Scope
                key={id}
                {...{ id, tab, open, reviewer }}
                picker={
                  reviewer && (
                    <select
                      aria-label="Contractor"
                      value={id}
                      onChange={(e) => {
                        choose(e.target.value);
                        go("Overview");
                      }}
                    >
                      {choices.data.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.code}
                        </option>
                      ))}
                    </select>
                  )
                }
              />
            )
          )}
        </article>
      </main>
      {account && (
        <Modal title="Account" close={() => show(false)}>
          <Account user={user} />
        </Modal>
      )}
    </div>
  );
}
function Scope({ id, tab, open, reviewer, picker }) {
  const client = contractorApi(id);
  const [rev, refresh] = useState(0);
  const changed = () => refresh((r) => r + 1);
  const overview = useRemote(client.overview, [rev]);
  const workers = useRemote(client.workers, [rev]);
  const data = overview.data;
  const props = {
    client,
    workers: workers.data || [],
    changed,
    reviewer,
    overview: data,
    rev,
  };
  return (
    <>
      <div className="scopeBar">
        <Building2 />
        {picker || <b>{data?.contractor.name || "My workforce"}</b>}
        <button onClick={changed} aria-label="Refresh contractor data">
          <RefreshCw />
          Refresh
        </button>
      </div>
      <Feedback state={overview} />
      <Feedback state={workers} />
      {tab === "Bills" ? (
        <Bills {...props} />
      ) : (
        data &&
        (tab === "Overview" ? (
          <Dashboard {...{ data, open }} />
        ) : tab === "Workers" || tab === "Wage rates" ? (
          <Workers key={tab} {...props} wages={tab === "Wage rates"} />
        ) : (
          <Schedule key={tab} {...props} leave={tab === "Leave requests"} />
        ))
      )}
    </>
  );
}
function Dashboard({ data, open }) {
  const { contractor: c, manpower: m, bills, pendingLeaves } = data;
  const expired = c.validUntil && date(c.validUntil) < today();
  const cards = [
    ["Deployed workers", m.activeWorkers, Users, "Workers"],
    ["Present today", m.presentToday, UserCheck, "Shift rosters"],
    ["Pending leave", pendingLeaves, CalendarClock, "Leave requests"],
    ["Submitted bills", bills.submittedBills, ReceiptText, "Bills"],
  ];
  return (
    <>
      <Header
        title="Contractor overview"
        text={
          "Workforce and billing activity for " +
          c.name +
          " · " +
          today() +
          " IST"
        }
      />
      <div className="metrics">
        {cards.map(([label, value, Icon, link], i) => (
          <button
            key={label}
            className={"metric color" + i}
            onClick={() => open(link)}
          >
            <span>
              <i>
                <Icon />
              </i>
              {label}
            </span>
            <strong>{value}</strong>
            <ChevronRight />
          </button>
        ))}
      </div>
      <div className="overviewPair">
        <section className="panel">
          <h2>Deployment</h2>
          <div className="capacity">
            <b>{m.activeWorkers} deployed</b>
            <span>
              {m.approvedManpower == null
                ? "No limit set"
                : m.approvedManpower + " approved"}
            </span>
          </div>
          {m.approvedManpower != null && (
            <progress value={m.activeWorkers} max={m.approvedManpower || 1} />
          )}
          {m.overLimit && <p className="warning">Approved manpower exceeded</p>}
          <Details
            data={{
              "Available slots": m.availableSlots,
              "Consent recorded": m.consentedWorkers,
              "Contract start": date(c.validFrom),
              "Valid until": date(c.validUntil),
            }}
          />
          {expired && <p className="warning">Contract expired</p>}
          <button className="back" onClick={() => open("Workers")}>
            View workers
            <ChevronRight />
          </button>
        </section>
        <section className="panel">
          <h2>Billing queue</h2>
          {[
            ["Draft", bills.draftBills],
            ["Submitted", bills.submittedBills],
            ["Approved", bills.approvedBills],
          ].map(([label, n]) => (
            <button className="queue" key={label} onClick={() => open("Bills")}>
              <Badge value={label.toUpperCase()} />
              <b>{n}</b>
              <ChevronRight />
            </button>
          ))}
          <button className="back" onClick={() => open("Bills")}>
            All bills
            <ChevronRight />
          </button>
        </section>
      </div>
    </>
  );
}
const unique = (items) =>
  Array.from(new Map(items.filter(Boolean).map((x) => [x.id, x])).values());
function WorkerForm({ client, workers, reviewer, worker: w, done, overview }) {
  const existing = !!w.id;
  const refs = useRemote(
    (s) => Promise.all([api.tree(s), api.list("designations", "", s)]),
    [],
    reviewer,
  );
  const [plantId, plant] = useState(w.plantId || ""),
    [sectionId, section] = useState(w.sectionId || ""),
    [departmentId, dept] = useState(w.departmentId || ""),
    [designationId, title] = useState(w.designationId || "");
  const plants = reviewer
    ? (refs.data?.[0] || []).flatMap((c) =>
        c.plants.map((p) => ({ ...p, name: c.name + " / " + p.name })),
      )
    : unique(workers.map((x) => x.plant));
  const sections = reviewer
    ? plants.find((p) => p.id === plantId)?.sections || []
    : unique(
        workers
          .filter((x) => plantId && x.plantId === plantId)
          .map((x) => x.section),
      );
  const departments = reviewer
    ? sections.find((x) => x.id === sectionId)?.departments || []
    : unique(
        workers
          .filter((x) => sectionId && x.sectionId === sectionId)
          .map((x) => x.department),
      );
  const titles = reviewer
    ? refs.data?.[1] || []
    : unique(workers.map((x) => x.designation));
  function changeSection(v) {
    section(v);
    dept("");
  }
  async function save(data) {
    const body = {
      name: data.name,
      phone: data.phone || null,
      plantId: plantId || null,
      sectionId: sectionId || null,
      departmentId: departmentId || null,
      designationId: designationId || null,
    };
    if (existing) {
      if (
        !w.active &&
        data.active === "true" &&
        overview.manpower.availableSlots === 0
      )
        throw Error("Approved manpower limit reached.");
      await client.update(w.id, { ...body, active: data.active === "true" });
    } else {
      if (data.overtimeHourlyRate && !data.dailyRate)
        throw Error("Enter the daily rate before adding overtime.");
      await client.create({
        ...body,
        email: data.email,
        employeeCode: data.employeeCode,
        joinedAt: data.joinedAt
          ? new Date(data.joinedAt).toISOString()
          : undefined,
        consentAt: data.consentGranted ? new Date().toISOString() : null,
        dailyRate: data.dailyRate ? Number(data.dailyRate) : undefined,
        overtimeHourlyRate: data.overtimeHourlyRate
          ? Number(data.overtimeHourlyRate)
          : undefined,
      });
    }
    done();
  }
  return (
    <>
      <Feedback state={refs} />
      <Submit
        label="Save worker"
        action={save}
        disabled={reviewer && !refs.data}
      >
        <Field label="Full name" name="name" value={w.name} maxLength={120} />
        <Field
          label="Phone"
          name="phone"
          type="tel"
          optional
          value={w.phone}
          maxLength={40}
        />
        {existing ? (
          <label>
            Status
            <select name="active" defaultValue={String(w.active)}>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </select>
          </label>
        ) : (
          <>
            <Field label="Worker ID" name="employeeCode" maxLength={64} />
            <Field label="Email" type="email" name="email" />
            <Field
              label="Join date"
              name="joinedAt"
              type="date"
              optional
              value={today()}
            />
            <label className="wide confirm">
              <input type="checkbox" name="consentGranted" value="true" />
              Face recognition consent received
            </label>
            <Field label="Daily rate" name="dailyRate" type="number" optional />
            <Field
              label="Overtime per hour"
              name="overtimeHourlyRate"
              type="number"
              optional
            />
          </>
        )}
        <h3 className="wide">Deployment</h3>
        <Pick
          name="plantId"
          label="Plant"
          items={plants}
          value={plantId}
          set={(v) => {
            plant(v);
            changeSection("");
          }}
        />
        <Pick
          name="sectionId"
          label="Section"
          items={sections}
          value={sectionId}
          set={changeSection}
        />
        <Pick
          name="departmentId"
          label="Department"
          items={departments}
          value={departmentId}
          set={dept}
        />
        <Pick
          name="designationId"
          label="Designation"
          items={titles}
          value={designationId}
          set={title}
        />
        {!reviewer && (
          <p>
            Choices come from your existing workforce. HR can assign additional
            sites and designations.
          </p>
        )}
      </Submit>
    </>
  );
}
function Workers(props) {
  const { workers, wages, changed, client, overview } = props;
  const [q, search] = useState(""),
    [dialog, show] = useState(null);
  const w = dialog?.worker;
  function done() {
    show(null);
    changed();
  }
  function edit(worker) {
    show({
      worker,
      title: wages ? "Set wage" : worker.id ? "Edit worker" : "Add worker",
    });
  }
  const full = overview.manpower.availableSlots === 0;
  return (
    <>
      <Header
        title={wages ? "Wage rates" : "Workers"}
        text={
          wages
            ? "Daily and overtime rates for contract workers."
            : "Manage worker registration and deployment."
        }
      >
        {!wages && (
          <Add onClick={() => edit({})} disabled={full}>
            Add worker
          </Add>
        )}
      </Header>
      {full && !wages && (
        <p className="warning">
          Approved manpower limit reached. Contact HR to increase the limit.
        </p>
      )}
      <section className="panel">
        <div className="toolbar">
          <SearchBox value={q} set={search} />
          {workers.length} workers
        </div>
        <Grid
          columns={
            wages
              ? [
                  "Worker",
                  "Daily rate",
                  "Overtime / hour",
                  "Effective from",
                  "Action",
                ]
              : [
                  "Worker",
                  "Plant",
                  "Section",
                  "Department",
                  "Designation",
                  "Status",
                  "Action",
                ]
          }
          rows={workers.filter((x) => matches(x, q))}
          render={(x) => {
            const name = (
              <Person
                user={x}
                onClick={() => show({ worker: x, title: "Worker profile" })}
              />
            );
            const button = (
              <button className="btn" onClick={() => edit(x)}>
                <Pencil />
                {wages ? "Set wage" : "Edit"}
              </button>
            );
            const r = x.workerWageRate;
            return wages
              ? [
                  name,
                  money(r?.dailyRate),
                  money(r?.overtimeHourlyRate),
                  date(r?.effectiveFrom),
                  button,
                ]
              : [
                  name,
                  x.plant?.name,
                  x.section?.name,
                  x.department?.name,
                  x.designation?.name,
                  <Badge value={x.active ? "ACTIVE" : "INACTIVE"} />,
                  button,
                ];
          }}
        />
      </section>
      {dialog && (
        <Modal title={dialog.title} close={() => show(null)}>
          {dialog.title === "Worker profile" ? (
            <>
              <h3>{w.name}</h3>
              <Details
                data={{
                  "Worker ID": w.employeeCode,
                  Email: w.email,
                  Phone: w.phone,
                  Joined: date(w.joinedAt),
                  Consent: date(w.consentAt),
                  "Face samples": w._count?.faceEmbeddings,
                  Plant: w.plant?.name,
                  Section: w.section?.name,
                  Department: w.department?.name,
                  Designation: w.designation?.name,
                  "Daily rate": money(w.workerWageRate?.dailyRate),
                }}
              />
              <button className="btn primary" onClick={() => edit(w)}>
                {wages ? "Set wage" : "Edit worker"}
              </button>
            </>
          ) : wages ? (
            <Submit
              label="Save wage"
              action={async (d) => {
                await client.wage(w.id, {
                  dailyRate: +d.dailyRate,
                  overtimeHourlyRate: +d.overtimeHourlyRate,
                  effectiveFrom: d.effectiveFrom
                    ? new Date(d.effectiveFrom).toISOString()
                    : undefined,
                });
                done();
              }}
            >
              <p>
                {w.name} · {w.employeeCode}
              </p>
              <Field
                label="Daily rate"
                name="dailyRate"
                value={w.workerWageRate?.dailyRate}
                type="number"
              />
              <Field
                label="Overtime per hour"
                name="overtimeHourlyRate"
                type="number"
                value={w.workerWageRate?.overtimeHourlyRate ?? 0}
              />
              <Field
                name="effectiveFrom"
                label="Effective from"
                type="date"
                optional
              />
              <p>
                Bills use the current daily rate. Overtime is recorded
                separately and is not included in bill totals.
              </p>
            </Submit>
          ) : (
            <WorkerForm {...props} worker={w} done={done} />
          )}
        </Modal>
      )}
    </>
  );
}

function Review({ action, paid = false }) {
  return (
    <Submit
      label={paid ? "Confirm paid" : "Save decision"}
      action={(d) => action({ ...d, status: paid ? "PAID" : d.status })}
    >
      {paid ? (
        <p>
          Confirm payment has already been made. This action records the status
          only.
        </p>
      ) : (
        <label className="wide">
          Decision
          <select name="status" required defaultValue="">
            <option value="">Choose a decision</option>
            <option value="APPROVED">Approve</option>
            <option value="REJECTED">Reject</option>
          </select>
        </label>
      )}
      <Note name="reviewNote" label="Review note" />
    </Submit>
  );
}
function Schedule({ leave, client, workers, reviewer, changed, rev }) {
  const [status, setStatus] = useState(""),
    [filters, filter] = useState({}),
    [dialog, show] = useState(null),
    [userId, pick] = useState("");
  const list = useRemote(
    (s) => (leave ? client.leaves(s, status) : client.rosters(s, filters)),
    [status, filters, rev],
  );
  const item = dialog?.item;
  function open(title, item = {}) {
    pick(item.userId || filters.userId || "");
    show({ title, item });
  }
  function done() {
    show(null);
    filter({});
    setStatus("");
    changed();
  }
  async function save(d) {
    if (leave) {
      if (d.fromDate > d.toDate)
        throw Error("The end date must be on or after the start date.");
      await client.leave(d);
    } else {
      if (d.startsAt === d.endsAt)
        throw Error("Choose different start and end times.");
      await client.roster({
        ...d,
        userId,
        shiftDate: item.id ? date(item.shiftDate) : d.shiftDate,
      });
    }
    done();
  }
  const action = leave ? "Request leave" : "Assign shift";
  return (
    <>
      <Header
        title={leave ? "Leave requests" : "Shift rosters"}
        text={
          leave
            ? reviewer
              ? "Review requests submitted by contractors."
              : "Send leave requests to HR for review."
            : "Assign one shift per worker per day."
        }
      >
        {(!leave || !reviewer) && (
          <Add
            onClick={() => open(action)}
            disabled={!workers.some((w) => w.active)}
          >
            {action}
          </Add>
        )}
      </Header>
      <section className="panel">
        <div className="toolbar">
          {leave ? (
            <label>
              Status
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">All statuses</option>
                {["PENDING", "APPROVED", "REJECTED"].map((v) => (
                  <option value={v} key={v}>
                    {pretty(v)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <>
              <Pick
                label="Worker"
                items={workers}
                value={filters.userId || ""}
                set={(userId) => filter({ ...filters, userId })}
                placeholder="All workers"
              />
              {["from", "to"].map((k) => (
                <label key={k}>
                  {k === "from" ? "From" : "To"}
                  <input
                    type="date"
                    value={filters[k] || ""}
                    onChange={(e) =>
                      filter({ ...filters, [k]: e.target.value })
                    }
                  />
                </label>
              ))}
              <button className="btn" onClick={() => filter({})}>
                Clear
              </button>
            </>
          )}
        </div>
        <Feedback state={list} />
        {list.data && (
          <Grid
            columns={
              leave
                ? ["Worker", "From", "To", "Reason", "Status", "Review"]
                : ["Worker", "Department", "Date", "Shift", "Time", "Actions"]
            }
            rows={list.data.data}
            empty={
              leave ? "No leave requests." : "No shifts in this selection."
            }
            render={(x) => {
              const name = (
                <div className="person">
                  <div>
                    <b>{x.user.name}</b>
                    <span>{x.user.employeeCode}</span>
                  </div>
                </div>
              );
              return leave
                ? [
                    name,
                    date(x.fromDate),
                    date(x.toDate),
                    <div className="note">{x.reason || "—"}</div>,
                    <Badge value={x.status} />,
                    reviewer && x.status === "PENDING" ? (
                      <button
                        className="btn"
                        onClick={() => open("Review leave", x)}
                      >
                        Review
                      </button>
                    ) : (
                      <div className="note">
                        {x.reviewNote || "—"}
                        {x.reviewedAt && <p>{date(x.reviewedAt)}</p>}
                      </div>
                    ),
                  ]
                : [
                    name,
                    x.user.department?.name,
                    date(x.shiftDate),
                    x.shiftName,
                    x.startsAt + " – " + x.endsAt,
                    <div className="actions">
                      <button
                        className="btn"
                        onClick={() => open("Edit shift", x)}
                      >
                        Edit
                      </button>
                      <button
                        aria-label={"Remove shift for " + x.user.name}
                        onClick={() => open("Remove shift", x)}
                      >
                        <Trash2 />
                      </button>
                    </div>,
                  ];
            }}
          />
        )}
      </section>
      {dialog && (
        <Modal title={dialog.title} close={() => show(null)}>
          {dialog.title === "Review leave" ? (
            <>
              <p>
                {item.user.name} · {date(item.fromDate)} to {date(item.toDate)}
              </p>
              <p>{item.reason}</p>
              <Review
                action={async (d) => {
                  await client.reviewLeave(item.id, d);
                  done();
                }}
              />
            </>
          ) : dialog.title === "Remove shift" ? (
            <Submit
              label="Confirm removal"
              action={async () => {
                await client.remove(item.id);
                done();
              }}
            >
              <p>
                Remove {item.user.name}’s {item.shiftName} shift on{" "}
                {date(item.shiftDate)}?
              </p>
            </Submit>
          ) : (
            <Submit
              label={leave ? "Submit request" : "Save shift"}
              action={save}
            >
              {item.id ? (
                <p>
                  {item.user.name} · {date(item.shiftDate)}
                </p>
              ) : (
                <Pick
                  name="userId"
                  label="Worker"
                  required
                  items={workers.filter((w) => w.active)}
                  value={userId}
                  set={pick}
                  placeholder="Select worker"
                />
              )}
              {leave ? (
                <>
                  <Field name="fromDate" label="From" type="date" />
                  <Field name="toDate" label="To" type="date" />
                  <Note name="reason" label="Reason" />
                </>
              ) : (
                <>
                  {!item.id && (
                    <Field
                      name="shiftDate"
                      label="Shift date"
                      type="date"
                      value={today()}
                    />
                  )}
                  <Field
                    label="Shift name"
                    name="shiftName"
                    maxLength={80}
                    value={item.shiftName}
                  />
                  <Field
                    name="startsAt"
                    label="Starts at"
                    type="time"
                    value={item.startsAt}
                  />
                  <Field
                    name="endsAt"
                    label="Ends at"
                    type="time"
                    value={item.endsAt}
                  />
                  {!item.id && (
                    <p>
                      Saving replaces any existing shift for this worker on the
                      selected day.
                    </p>
                  )}
                </>
              )}
            </Submit>
          )}
        </Modal>
      )}
    </>
  );
}

const editable = (b) => ["DRAFT", "REJECTED"].includes(b.status);
function Generate({ bills, action }) {
  const [month, set] = useState(today().slice(0, 7));
  const old = bills.find((b) => period(b) === month);
  const locked = old && !editable(old);
  return (
    <Submit
      label={old && !locked ? "Replace bill" : "Create draft"}
      disabled={!month || locked}
      action={(d) => {
        const [year, m] = month.split("-").map(Number);
        return action({
          year,
          month: m,
          serviceCharge: +d.serviceCharge,
          deductions: +d.deductions,
          notes: d.notes,
        });
      }}
    >
      <label className="wide">
        Bill month
        <input
          required
          type="month"
          min="2020-01"
          max="2100-12"
          value={month}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <Field
        key={month + "service"}
        label="Service charge"
        name="serviceCharge"
        type="number"
        value={old?.serviceCharge ?? 0}
      />
      <Field
        key={month + "deduct"}
        label="Deductions"
        name="deductions"
        type="number"
        value={old?.deductions ?? 0}
      />
      <Note value={old?.notes} key={month + "notes"} />
      <p>
        The server counts present, late and excused attendance records in IST
        and applies current daily rates for active workers.
      </p>
      {locked ? (
        <strong role="alert">
          This bill is {pretty(old.status).toLowerCase()} and cannot be
          replaced.
        </strong>
      ) : (
        old && (
          <label key={month} className="wide confirm">
            <input type="checkbox" required />
            Replace the existing {old.status.toLowerCase()} bill
          </label>
        )
      )}
    </Submit>
  );
}
function Bills({ client, reviewer, changed, rev }) {
  const [id, select] = useState(""),
    [modal, show] = useState("");
  const list = useRemote(client.bills, [rev]);
  const details = useRemote((s) => client.bill(id, s), [id, rev], !!id);
  const bill = details.data?.bill?.id === id ? details.data.bill : null;
  function done(key = id) {
    show("");
    select(key);
    changed();
  }
  return !id ? (
    <>
      <Header
        title="Bills"
        text="Monthly contractor wages, charges and payment status."
      >
        {!reviewer && (
          <Add onClick={() => show("Generate bill")} disabled={!list.data}>
            Generate bill
          </Add>
        )}
      </Header>
      <Feedback state={list} />
      {list.data && (
        <section className="panel">
          <Grid
            columns={[
              "Bill month",
              "Workers",
              "Payable days",
              "Wages",
              "Net amount",
              "Status",
            ]}
            rows={list.data.data}
            empty="No bills for this contractor yet."
            render={(b) => [
              <button className="monthLink" onClick={() => select(b.id)}>
                {monthName(b)}
                <ChevronRight />
              </button>,
              b.workerCount,
              b.totalDays,
              money(b.totalWages),
              money(b.netAmount),
              <Badge value={b.status} />,
            ]}
          />
        </section>
      )}
      {modal && (
        <Modal title={modal} close={() => show("")}>
          <Generate
            bills={list.data.data}
            action={async (d) => done((await client.generate(d)).bill.id)}
          />
        </Modal>
      )}
    </>
  ) : (
    <>
      <button className="back" onClick={() => select("")}>
        <ArrowLeft />
        All bills
      </button>
      <Feedback state={details} />
      {bill && (
        <>
          <Header
            title={monthName(bill)}
            text={
              <>
                <Badge value={bill.status} /> · {bill.workerCount} workers ·{" "}
                {bill.totalDays} payable days
              </>
            }
          >
            <Export
              name={
                "contractor-bill-" +
                bill.contractor.code +
                "-" +
                period(bill) +
                ".csv"
              }
              get={() => client.csv(id)}
            />
            {!reviewer && editable(bill) && (
              <button
                className="btn primary"
                onClick={() => show("Submit bill")}
              >
                <Send />
                Submit bill
              </button>
            )}
            {reviewer && bill.status === "SUBMITTED" && (
              <button
                className="btn primary"
                onClick={() => show("Review bill")}
              >
                <ClipboardCheck />
                Review bill
              </button>
            )}
            {reviewer && bill.status === "APPROVED" && (
              <button
                className="btn primary"
                onClick={() => show("Mark as paid")}
              >
                <Check />
                Mark as paid
              </button>
            )}
          </Header>
          <div className="payTotals">
            {Object.entries({
              "Total wages": bill.totalWages,
              "Service charge": bill.serviceCharge,
              Deductions: bill.deductions,
              "Net amount": bill.netAmount,
            }).map(([label, v]) => (
              <div className="panel" key={label}>
                {label}
                <b>{money(v)}</b>
              </div>
            ))}
          </div>
          {bill.notes && <p>Notes · {bill.notes}</p>}
          {bill.submittedAt && (
            <p>Last submission · {date(bill.submittedAt)}</p>
          )}
          {bill.reviewedAt && (
            <p>
              Last review · {date(bill.reviewedAt)} {bill.reviewNote}
            </p>
          )}
          {bill.items.some((x) => !x.dailyRate || !x.payableDays) && (
            <p className="warning">
              Some workers have a zero rate or no payable days. Check attendance
              and wage rates before approval.
            </p>
          )}
          <section className="panel billItems">
            <Grid
              columns={[
                "Worker",
                "Worker ID",
                "Department",
                "Designation",
                "Payable days",
                "Daily rate",
                "Wages",
              ]}
              rows={bill.items}
              render={(x) => [
                x.user.name,
                x.user.employeeCode,
                x.user.department?.name,
                x.user.designation?.name,
                x.payableDays,
                money(x.dailyRate),
                money(x.wageAmount),
              ]}
            />
          </section>
          {modal && (
            <Modal title={modal} close={() => show("")}>
              <p>
                {bill.contractor.name} · {monthName(bill)} ·{" "}
                {money(bill.netAmount)} net
              </p>
              {modal === "Submit bill" ? (
                <Submit
                  label="Confirm submission"
                  action={async () => {
                    await client.submit(id);
                    done();
                  }}
                >
                  <p>
                    Submitting locks this bill for HR review. Only rejected
                    bills can be revised after submission.
                  </p>
                </Submit>
              ) : (
                <Review
                  paid={modal === "Mark as paid"}
                  action={async (d) => {
                    await client.reviewBill(id, d);
                    done();
                  }}
                />
              )}
            </Modal>
          )}
        </>
      )}
    </>
  );
}
