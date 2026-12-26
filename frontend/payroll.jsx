import React, { useEffect, useState } from "react";
import {
  Download,
  Plus,
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
  ArrowLeft,
  Pencil,
  Check,
  X,
} from "lucide-react";
import { api } from "./api";
import { Feedback, Submit, useRemote } from "./hr";
import { Modal } from "./modal";
import "./payroll.css";

const money = (n) =>
  n == null
    ? "—"
    : n.toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
const date = (v) => v?.slice(0, 10) || "—";
const pretty = (s) =>
  s.charAt(0) + s.slice(1).toLowerCase().replaceAll("_", " ");
const period = (r) => r.year + "-" + String(r.month).padStart(2, "0");
const monthName = (r) =>
  new Date(r.year, r.month - 1).toLocaleDateString("en", {
    year: "numeric",
    month: "long",
  });
const parts = {
  basic: "Basic",
  hra: "HRA",
  allowances: "Allowances",
  deductions: "Deductions",
};
const amounts = (s) =>
  Object.fromEntries(
    Object.entries(parts).map(([k, label]) => [label, money(s[k])]),
  );

function Header({ title, text, children }) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}
function Export({ get, name, disabled }) {
  const [busy, set] = useState(false),
    [error, fail] = useState("");
  return (
    <>
      <button
        className="btn"
        disabled={busy || disabled}
        onClick={async () => {
          set(true);
          fail("");
          try {
            const blob = await get();
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = name;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 30000);
          } catch (e) {
            fail(e.message);
          } finally {
            set(false);
          }
        }}
      >
        <Download />
        {busy ? "Downloading…" : "Export CSV"}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
function Details({ data }) {
  return (
    <dl>
      {Object.entries(data).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
function Grid({ columns, rows, render, empty = "No matching records." }) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {columns.map((k) => (
              <th key={k}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {render(row).map((v, i) => (
                <td key={columns[i]}>{v ?? "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="emptyPay">{empty}</p>}
    </div>
  );
}
function Person({ user, onClick }) {
  return (
    <button className="person" onClick={onClick}>
      <div>
        <b>{user.name}</b>
        <span>{user.employeeCode}</span>
      </div>
    </button>
  );
}
function SearchBox({ value, set }) {
  return (
    <label className="search">
      <Search />
      <input
        type="search"
        placeholder="Search name, email or ID"
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
const matches = (user, q) =>
  [user.employeeCode, user.name, user.email]
    .join(" ")
    .toLowerCase()
    .includes(q.trim().toLowerCase());
function Badge({ value }) {
  return (
    <span
      className={
        "badge " +
        {
          ACTIVE: "s0",
          EXITED: "s2",
          DRAFT: "s1",
          PENDING: "s1",
          REJECTED: "rejected",
          SUBMITTED: "approved",
          INACTIVE: "s2",
          APPROVED: "approved",
          PAID: "s0",
        }[value]
      }
    >
      {pretty(value)}
    </span>
  );
}
const filters = {
  employmentType: "Employment type",
  role: "Role",
  active: "Status",
  plantId: "Plant",
  sectionId: "Section",
  departmentId: "Department",
  designationId: "Designation",
  contractorId: "Contractor",
};
function options(values) {
  return values.map((id) => ({ id, name: pretty(id) }));
}
export function MasterList({ org }) {
  const [page, go] = useState(1),
    [limit, size] = useState(20),
    [q, search] = useState(""),
    [term, apply] = useState(""),
    [values, set] = useState({}),
    [draft, edit] = useState(null),
    [person, show] = useState(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      apply(q.trim());
      go(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);
  const params = { ...values, search: term };
  const roster = useRemote(
    (s) => api.roster({ ...params, page, limit }, s),
    [values, term, page, limit],
  );
  const refs = useRemote(
    (signal) =>
      Promise.all(
        ["designations", "contractors"].map((k) => api.list(k, "", signal)),
      ),
    [],
  );
  const plants = (org.data || []).flatMap((c) =>
    c.plants.map((x) => ({ ...x, name: c.name + " / " + x.name })),
  );
  const sections = plants
    .filter((p) => !draft?.plantId || p.id === draft.plantId)
    .flatMap((p) => p.sections);
  const departments = sections
    .filter((x) => !draft?.sectionId || x.id === draft.sectionId)
    .flatMap((x) => x.departments);
  const choices = {
    employmentType: options(["EMPLOYEE", "CONTRACT_WORKER"]),
    role: options(["ADMIN", "MANAGER", "CONTRACTOR", "MEMBER"]),
    active: [
      { id: "true", name: "Active" },
      { id: "false", name: "Exited" },
    ],
    plantId: plants,
    sectionId: sections,
    departmentId: departments,
    designationId: refs.data?.[0] || [],
    contractorId: refs.data?.[1] || [],
  };
  const selected = Object.keys(values).filter((k) => values[k]);
  const meta = roster.data?.pagination;
  function change(k, v) {
    const next = { ...draft, [k]: v };
    if (k === "plantId") next.sectionId = "";
    if (k === "plantId" || k === "sectionId") next.departmentId = "";
    edit(next);
  }
  return (
    <div className="pay">
      <Header
        title="Master list"
        text="Review workforce records, consent and monthly pay."
      >
        <Export
          name="hr-master-list.csv"
          disabled={!meta?.total || q.trim() !== term}
          get={() => api.rosterCsv(params)}
        />
      </Header>
      <section className="panel">
        <div className="toolbar">
          <SearchBox value={q} set={search} />
          <button className="btn" onClick={() => edit(values)}>
            <SlidersHorizontal />
            Filters {selected.length || ""}
          </button>
        </div>
        {selected.length > 0 && (
          <div className="chips">
            {selected.map((k) => (
              <button
                key={k}
                onClick={() => {
                  set({ ...values, [k]: "" });
                  go(1);
                }}
              >
                {filters[k]} ·{" "}
                {choices[k].find((o) => o.id === values[k])?.name}
                <X />
              </button>
            ))}
            <button
              onClick={() => {
                set({});
                go(1);
              }}
            >
              Clear filters
            </button>
          </div>
        )}
        <Feedback state={roster} />
        {meta && (
          <>
            <Grid
              columns={[
                "Employee",
                "Department",
                "Designation",
                "Type",
                "Consent",
                "Face samples",
                "Monthly net",
                "Status",
              ]}
              rows={roster.data.data}
              render={(u) => [
                <Person user={u} onClick={() => show(u)} />,
                u.department?.name,
                u.designation?.name,
                pretty(u.employmentType),
                u.consentGranted ? "Granted" : "Missing",
                u.faceSamples,
                money(u.salary?.monthlyNet),
                <Badge value={u.status} />,
              ]}
            />
            <div className="bottom">
              {meta.total} records
              <select
                aria-label="Rows per page"
                value={limit}
                onChange={(e) => {
                  size(+e.target.value);
                  go(1);
                }}
              >
                {[10, 20, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n} per page
                  </option>
                ))}
              </select>
              <button
                aria-label="Previous page"
                disabled={page <= 1}
                onClick={() => go(page - 1)}
              >
                <ChevronLeft />
              </button>
              {page} / {meta.totalPages}
              <button
                aria-label="Next page"
                disabled={page >= meta.totalPages}
                onClick={() => go(page + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          </>
        )}
      </section>
      {draft && (
        <Modal title="Filter master list" close={() => edit(null)}>
          <Feedback state={org} />
          <Feedback state={refs} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              set(draft);
              go(1);
              edit(null);
            }}
          >
            {Object.entries(filters).map(([k, label]) => (
              <label key={k}>
                {label}
                <select
                  name={k}
                  value={draft[k] || ""}
                  onChange={(e) => change(k, e.target.value)}
                >
                  <option value="">All</option>
                  {choices[k].map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                      {o.code ? " · " + o.code : ""}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <div className="actions">
              <button className="btn" type="button" onClick={() => edit({})}>
                Reset
              </button>
              <button className="btn primary">Apply filters</button>
            </div>
          </form>
        </Modal>
      )}
      {person && (
        <Modal title={person.name} close={() => show(null)}>
          <Details
            data={{
              "Employee ID": person.employeeCode,
              Email: person.email,
              Phone: person.phone,
              Role: pretty(person.role),
              Type: pretty(person.employmentType),
              Status: pretty(person.status),
              Joined: date(person.joinedAt),
              Exited: date(person.exitedAt),
              Company: org.data?.find((c) =>
                c.plants.some((x) => x.id === person.plant?.id),
              )?.name,
              Plant: person.plant?.name,
              Section: person.section?.name,
              Department: person.department?.name,
              Designation: person.designation?.name,
              Contractor: person.contractor?.name,
              Consent: person.consentGranted
                ? date(person.consentAt)
                : "Missing",
              "Face samples": person.faceSamples,
            }}
          />
          <h3>Monthly salary</h3>
          {person.salary ? (
            <Details
              data={{
                ...amounts(person.salary),
                "Gross pay": money(person.salary.monthlyGross),
                "Net pay": money(person.salary.monthlyNet),
                "Effective from": date(person.salary.effectiveFrom),
              }}
            />
          ) : (
            <p>No salary configured.</p>
          )}
        </Modal>
      )}
    </div>
  );
}

export function Salaries({ people, directory }) {
  const state = useRemote(api.salaries, []);
  const [id, select] = useState(null),
    [q, search] = useState("");
  const current = state.data?.data.find((s) => s.user.id === id);
  const eligible = people.filter(
    (p) => p.active && p.employmentType === "EMPLOYEE",
  );
  async function save(data) {
    const values = Object.fromEntries(
      Object.keys(parts).map((k) => [k, Number(data[k])]),
    );
    await api.setSalary(id, values);
    select(null);
    state.retry();
  }
  return (
    <div className="pay">
      <Header
        title="Salary structures"
        text="Manage monthly pay components for employees."
      >
        <button
          className="btn primary"
          disabled={!state.data || !eligible.length}
          onClick={() => select("")}
        >
          <Plus />
          Set salary
        </button>
      </Header>
      <Feedback state={directory} />
      <Feedback state={state} />
      {state.data && (
        <section className="panel">
          <div className="toolbar">
            <SearchBox value={q} set={search} />
            {state.data.data.length} configured
          </div>
          <Grid
            columns={[
              "Employee",
              "Basic",
              "HRA",
              "Allowances",
              "Deductions",
              "Effective from",
              "Action",
            ]}
            rows={state.data.data.filter((s) => matches(s.user, q))}
            empty={
              q
                ? "No matching employees."
                : "No salaries configured yet. Select Set salary to get started."
            }
            render={(s) => [
              <div className="person">
                <div>
                  <b>{s.user.name}</b>
                  <span>{s.user.employeeCode}</span>
                </div>
              </div>,
              ...Object.values(amounts(s)),
              date(s.effectiveFrom),
              <button className="btn" onClick={() => select(s.user.id)}>
                <Pencil />
                Edit
              </button>,
            ]}
          />
        </section>
      )}
      {id !== null && (
        <Modal title="Set salary" close={() => select(null)}>
          <Submit label="Save salary" action={save} disabled={!id}>
            <label className="wide">
              Employee
              <select
                required
                value={id}
                onChange={(e) => select(e.target.value)}
              >
                <option value="">Select employee</option>
                {current && !eligible.some((p) => p.uid === id) && (
                  <option value={id}>{current.user.name}</option>
                )}
                {eligible.map((p) => (
                  <option key={p.uid} value={p.uid}>
                    {p.name} · {p.employeeCode}
                  </option>
                ))}
              </select>
            </label>
            {Object.entries(parts).map(([k, label]) => (
              <label key={id + k}>
                {label}
                <input
                  required
                  name={k}
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={current?.[k] ?? 0}
                />
              </label>
            ))}
            <p>
              Saving replaces the employee’s current salary structure
              immediately.
            </p>
          </Submit>
        </Modal>
      )}
    </div>
  );
}

function RunForm({ runs, done }) {
  const now = new Date();
  const [month, set] = useState(
    period({ year: now.getFullYear(), month: now.getMonth() + 1 }),
  );
  const existing = runs.find((r) => period(r) === month);
  const locked = existing && existing.status !== "DRAFT";
  async function run({ workingDays, attendanceMode }) {
    const [year, m] = month.split("-").map(Number);
    const result = await api.runPayroll({
      year,
      month: m,
      workingDays: Number(workingDays),
      attendanceMode,
    });
    done(result.payrollRun.id, result.attendanceModeUsed);
  }
  return (
    <Submit
      action={run}
      disabled={locked || !month}
      label={existing && !locked ? "Replace draft" : "Create draft"}
    >
      <label>
        Pay month
        <input
          type="month"
          min="2020-01"
          max="2100-12"
          required
          value={month}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <label>
        Working days
        <input
          name="workingDays"
          type="number"
          required
          min="1"
          max="31"
          key={month}
          defaultValue={existing?.workingDays ?? 26}
        />
      </label>
      <label>
        Attendance mode
        <select name="attendanceMode">
          <option value="AUTO">Automatic</option>
          <option value="PRORATED">Prorated</option>
          <option value="FULL">Full month</option>
        </select>
      </label>
      <p>
        Includes active employees only. Automatic mode prorates pay if any
        attendance is recorded for the month. Otherwise it uses full pay.
        Employees without salary structures receive zero pay.
      </p>
      {locked ? (
        <strong role="alert">
          This month is {existing.status.toLowerCase()} and cannot be run again.
        </strong>
      ) : (
        existing && (
          <label key={month} className="wide confirm">
            <input type="checkbox" required />
            Replace all payslips in this draft
          </label>
        )
      )}
    </Submit>
  );
}

export function Payroll({ admin }) {
  const runs = useRemote(api.runs, []);
  const [id, select] = useState(""),
    [mode, setMode] = useState(""),
    [modal, show] = useState(""),
    [q, search] = useState(""),
    [slip, view] = useState(null);
  const details = useRemote((s) => api.run(id, s), [id], !!id);
  const run =
    details.data?.payrollRun?.id === id ? details.data.payrollRun : null;
  const open = (value, attendance = "") => {
    show("");
    select(value);
    setMode(attendance);
    search("");
  };
  const action = run?.status === "DRAFT" ? "Approve payroll" : "Mark as paid";
  async function advance() {
    await api.setStatus(id, run.status === "DRAFT" ? "APPROVED" : "PAID");
    show("");
    details.retry();
    runs.retry();
  }
  return (
    <div className="pay">
      {!id ? (
        <>
          <Header
            title="Payroll"
            text="Review monthly payroll runs and employee payslips."
          >
            {admin && (
              <button
                className="btn primary"
                disabled={!runs.data}
                onClick={() => show("Run payroll")}
              >
                <Plus />
                Run payroll
              </button>
            )}
          </Header>
          <Feedback state={runs} />
          {runs.data && (
            <section className="panel">
              <Grid
                columns={[
                  "Pay month",
                  "Employees",
                  "Working days",
                  "Gross pay",
                  "Deductions",
                  "Net pay",
                  "Status",
                ]}
                rows={runs.data.data}
                empty="No payroll runs yet."
                render={(r) => [
                  <button className="monthLink" onClick={() => open(r.id)}>
                    {monthName(r)}
                    <ChevronRight />
                  </button>,
                  r.employeeCount,
                  r.workingDays,
                  money(r.totalGross),
                  money(r.totalDeductions),
                  <b>{money(r.totalNet)}</b>,
                  <Badge value={r.status} />,
                ]}
              />
            </section>
          )}
          {modal === "Run payroll" && (
            <Modal title={modal} close={() => show("")}>
              <RunForm
                runs={runs.data.data}
                done={(id, used) => {
                  runs.retry();
                  open(id, used);
                }}
              />
            </Modal>
          )}
        </>
      ) : (
        <>
          <button className="back" onClick={() => open("")}>
            <ArrowLeft />
            All payroll runs
          </button>
          <Feedback state={details} />
          {run && (
            <>
              <Header
                title={monthName(run)}
                text={
                  <>
                    <Badge value={run.status} /> · {run.workingDays} working
                    days {mode && " · " + pretty(mode) + " pay"}
                    {run.approvedAt && " · Approved " + date(run.approvedAt)}
                  </>
                }
              >
                <Export
                  name={"payroll-" + period(run) + ".csv"}
                  get={() => api.payrollCsv(id)}
                />
                {admin && run.status !== "PAID" && (
                  <button className="btn primary" onClick={() => show(action)}>
                    <Check />
                    {action}
                  </button>
                )}
              </Header>
              <div className="payTotals">
                {Object.entries({
                  Employees: run.employeeCount,
                  "Gross pay": money(run.totalGross),
                  Deductions: money(run.totalDeductions),
                  "Net pay": money(run.totalNet),
                }).map(([label, value]) => (
                  <div className="panel" key={label}>
                    {label}
                    <b>{value}</b>
                  </div>
                ))}
              </div>
              {run.payslips.some((s) => s.netPay === 0) && (
                <p className="warning">
                  {run.payslips.filter((s) => s.netPay === 0).length} payslips
                  have zero net pay.
                </p>
              )}
              <section className="panel">
                <div className="toolbar">
                  <SearchBox value={q} set={search} />
                  <b>Employee payslips</b>
                </div>
                <Grid
                  columns={[
                    "Employee",
                    "Department",
                    "Payable days",
                    "Gross pay",
                    "Deductions",
                    "Net pay",
                  ]}
                  rows={run.payslips.filter((s) => matches(s.user, q))}
                  render={(s) => [
                    <Person user={s.user} onClick={() => view(s)} />,
                    s.user.department?.name,
                    s.payableDays,
                    money(s.grossPay),
                    money(s.deductions),
                    <b>{money(s.netPay)}</b>,
                  ]}
                />
              </section>
              {slip && (
                <Modal title={slip.user.name} close={() => view(null)}>
                  <p>
                    {slip.user.employeeCode} · {monthName(run)}
                  </p>
                  <Details
                    data={{
                      Plant: slip.user.plant?.name,
                      Department: slip.user.department?.name,
                      Designation: slip.user.designation?.name,
                      Present: slip.presentDays,
                      Late: slip.lateDays,
                      Absent: slip.absentDays,
                      Excused: slip.excusedDays,
                      "Payable days": slip.payableDays,
                      ...amounts(slip),
                      "Gross pay": money(slip.grossPay),
                      "Net pay": money(slip.netPay),
                    }}
                  />
                </Modal>
              )}
              {modal && admin && (
                <Modal title={modal} close={() => show("")}>
                  <Submit
                    action={advance}
                    label={
                      run.status === "DRAFT"
                        ? "Confirm approval"
                        : "Confirm paid"
                    }
                  >
                    <p>
                      {monthName(run)} · {run.employeeCount} employees ·{" "}
                      {money(run.totalNet)} net pay
                    </p>
                    <p>
                      {run.status === "DRAFT"
                        ? "Approval locks this month and prevents recalculation."
                        : "Confirm that payment has already been made. This updates the record only."}
                    </p>
                  </Submit>
                </Modal>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
export {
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
};
