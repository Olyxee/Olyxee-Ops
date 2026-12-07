import { useEffect, useMemo, useRef, useState } from "react";
import { IdCard as IdCardGlyph, ChevronLeft, Copy, Network, AlertTriangle, Archive, ChartLine, Database, Lightbulb, Compass, Layers, Rocket, ArrowDownRight, ArrowLeft, ArrowUpRight, Bell, BriefcaseBusiness, Building2, Check, ChevronRight, CircleHelp, ClipboardList, Clock3, Code2, FileCheck2, FileText, GitPullRequest, Image, LayoutDashboard, ListTodo, LogOut, Megaphone, Menu, MessageSquare, MoreVertical, Pencil, Plus, Search, Settings, ShieldCheck, Trash2, Upload, UserPlus, UserRound, Users, X } from "lucide-react";
import { zipFiles } from "./zip-upload";
import { OrgView, ChangeRoleModal, useOrgAccess, OrgAccess, useFunctions, FunctionInfo } from "./OrgView";
import { AvatarPrompt } from "./AvatarPrompt";
import { PhotoEditor, checkPhotoFile } from "./PhotoEditor";
import "./project-page.css";
import "./objective-progress.css";
import "./objective-form.css";
import "./people-directory.css";
import { CeoSchedule, usePersonalCalendarAccess } from "./CeoSchedule";
import { IdCard } from "./IdCard";
import { CopyEmail } from "./CopyEmail";
import { CardViewer } from "./CardViewer";
import { BackButton } from "./BackButton";
import { peopleLedBy } from "../shared/project-teams.mjs";
import { dueSummary } from "../shared/due-text.mjs";
import { missingForObjective } from "../shared/objective-missing.mjs";
import { NotificationPopover } from "./Notifications";
import { GreetingToast } from "./GreetingToast";
import "./function-card.css";
import "./profile-card.css";
import { Audit, departments, seedProjects, seedTasks, seedAudit, seedNotices, seedWeeklyObjectives, seedStaffStatuses, Project, ProjectResource, Task, User, users, Notice, AccessRole, EmploymentType, AccountStatus, WeeklyObjective, WeeklyObjectiveResource, ObjectiveChecklistItem, ObjectiveStatus, StaffStatus, Availability } from "./data";
import { OFFICIAL_DEPARTMENTS, UNASSIGNED_DEPARTMENT } from "../shared/departments.mjs";
import { departmentDailyTrend } from "../shared/department-trend.mjs";
import { functionDelivery, mapDepartmentNames } from "../shared/function-metrics.mjs";
import { isOutOfOffice, availabilitySlug, shortDate as shortDay, localDay as todayKey } from "../shared/availability.mjs";
import "./status-ooo.css";
import { closeColleagues, cardCircle } from "../shared/directory.mjs";
import { majorObjectives, objectiveTeamLeadId } from "../shared/objective-handoff.mjs";
import { canTrackObjective, mergeRemoteProgress, parseChecklistLines, progressPercent } from "../shared/objective-progress.mjs";
import { teamWeeklyPerformance } from "../shared/team-performance.mjs";
import { departmentHourlyTrend } from "../shared/department-hourly-trend.mjs";
import { objectiveWorkFor } from "../shared/objective-work.mjs";
import { objectiveGroupsFor } from "../shared/objective-groups.mjs";
import { feedbackConversation, isManagerFeedback } from "../shared/feedback-conversation.mjs";
import FeedbackConversation from "./FeedbackConversation";
import Github from "./GithubIcon";
import "./person-modal.css";
import "./task-detail.css";
import "./intern-project-finder.css";
import "./task-create.css";
import "./department-management.css";

type View="Overview"|"Tasks"|"Projects"|"People"|"Blockers"|"Weekly Review"|"Organisation"|"Functions"|"Integrations"|"Audit Log"|"Settings"|"Notifications"|"Home"|"My Tasks"|"Feedback";
type DatabasePerson=User&{source:"Supabase";employmentStatus?:string;supervisorName?:string};
 const navGroups:{label:string;items:{name:View;icon:any}[]}[]=[
  {label:"Work",items:[{name:"Overview",icon:LayoutDashboard},{name:"Tasks",icon:ClipboardList},{name:"Projects",icon:BriefcaseBusiness}]},
  {label:"Team",items:[{name:"People",icon:Users},{name:"Functions",icon:Building2},{name:"Blockers",icon:AlertTriangle}]}];
const initials=(n:string)=>n.split(" ").map(x=>x[0]).join("").slice(0,2).toUpperCase();
const accessOf=(person:User):AccessRole=>person.opsRole||person.accessRole||(person.role==="Super Admin"?"Superadmin":person.role==="Manager"?"Manager":"Member");
const employmentOf=(person:User):EmploymentType=>person.employmentType||(person.role==="Intern"?"Intern":"Employee");
const isCurrentTeamMember=(person:User)=>employmentOf(person)!=="Intern"||person.active!==false;
const accountOf=(person:User):AccountStatus=>person.accountStatus||(person.active===false?"Suspended":"Active");
const isAdmin=(person:User)=>["Superadmin","Admin"].includes(accessOf(person));
const isManager=(person:User)=>accessOf(person)==="Manager";
const cardLevel=(person:User)=>employmentOf(person)==="Intern"?"Intern" as const:accessOf(person)==="Superadmin"?"Executive" as const:isAdmin(person)||isManager(person)?"Manager" as const:"Employee" as const;
const manages=(manager:User,person:User)=>person.orgManaged?person.reportsTo===manager.id:Boolean(manager.department)&&person.department===manager.department;
// Icon and colour for a function. The four original departments keep their look; other names follow their meaning;
// anything else (a function added later) gets a stable icon and colour of its own so it never looks like another one.
const legacyDepartmentStyle:Record<string,{icon:typeof Building2;tone:string}>={
  "Engineering":{icon:Code2,tone:"engineering"},
  "Research & Development (R&D)":{icon:Lightbulb,tone:"research"},
  "Data & Security":{icon:ShieldCheck,tone:"data"},
  "Sales & Marketing":{icon:Megaphone,tone:"sales"},
};
const departmentStyleRules:{test:RegExp;icon:typeof Building2;tone:string}[]=[
  {test:/data science|intelligence|analytic/i,icon:ChartLine,tone:"data"},
  {test:/growth|partner|sales|market/i,icon:Megaphone,tone:"sales"},
  {test:/research|r&d|\bai\b/i,icon:Lightbulb,tone:"research"},
  {test:/\bdata\b/i,icon:Database,tone:"data"},
  {test:/technolog|engineer|software|platform|product/i,icon:Code2,tone:"engineering"},
];
const spareDepartmentStyles:{icon:typeof Building2;tone:string}[]=[{icon:Compass,tone:"slate"},{icon:Rocket,tone:"rose"},{icon:Layers,tone:"indigo"}];
const departmentStyle=(department?:string):{icon:typeof Building2;tone:string}=>{
  const name=(department||"").trim();
  if(!name||name==="Unassigned")return{icon:Building2,tone:"unassigned"};
  if(legacyDepartmentStyle[name])return legacyDepartmentStyle[name];
  const rule=departmentStyleRules.find(item=>item.test.test(name));
  if(rule)return{icon:rule.icon,tone:rule.tone};
  let hash=0;for(const character of name)hash=(hash*31+character.charCodeAt(0))>>>0;
  return spareDepartmentStyles[hash%spareDepartmentStyles.length];
};
const departmentTone=(department?:string)=>`department-tone-${departmentStyle(department).tone}`;
function DepartmentIcon({department,size=20}:{department?:string;size?:number}){
  const Icon=departmentStyle(department).icon;
  return <Icon size={size} strokeWidth={1.85} aria-hidden="true"/>;
}
const emptyUser:User={id:"",name:"",email:"",employmentType:"Employee",accessRole:"Member",accountStatus:"Pending",department:"",active:false};
const currentDate=()=>new Date().toISOString().slice(0,10);
const localToday=()=>{const day=new Date();return `${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,"0")}-${String(day.getDate()).padStart(2,"0")}`};
const isOverdueTask=(task:Pick<Task,"status"|"due">)=>!["Completed","Cancelled"].includes(task.status)&&Boolean(task.due)&&task.due<localToday();
const overdueClass=(task:Pick<Task,"status"|"due">)=>isOverdueTask(task)?" task-overdue":"";
const OverdueBadge=({task}:{task:Pick<Task,"status"|"due">})=>isOverdueTask(task)?<span className="badge red overdue-badge">Overdue</span>:null;
const taskDepartments=(task:Task)=>task.departmentIds?.length?task.departmentIds:(task.department?[task.department]:[]);
const taskAssignees=(task:Task)=>task.assigneeIds?.length?task.assigneeIds:(task.assignee?[task.assignee]:[]);
const taskDepartmentLabel=(task:Task)=>{const names=taskDepartments(task);return names.length>2?`${names.slice(0,2).join(" · ")} · +${names.length-2}`:names.join(" · ")||"Unassigned"};
type DepartmentMarketRow={department:[string,string,string];currentCompleted:number;previousCompleted:number;change:number};
const departmentWeeklyPerformance=(departments:[string,string,string][],tasks:Task[],now:number,options:{belongs?:(task:Task,department:[string,string,string])=>boolean;keepOrder?:boolean}={}):DepartmentMarketRow[]=>{
  const today=new Date(now);
  const weekStart=new Date(today.getFullYear(),today.getMonth(),today.getDate()-((today.getDay()+6)%7));
  const previousWeekStart=new Date(weekStart.getFullYear(),weekStart.getMonth(),weekStart.getDate()-7);
  const previousCutoff=new Date(today.getFullYear(),today.getMonth(),today.getDate()-7,today.getHours(),today.getMinutes(),today.getSeconds(),today.getMilliseconds());
  const belongsTo=options.belongs||((task:Task,department:[string,string,string])=>taskDepartments(task).includes(department[0]));
  const completedBetween=(department:[string,string,string],start:number,end:number)=>tasks.filter(task=>{
    if(task.status!=="Completed"||!belongsTo(task,department))return false;
    const completedAt=task.completedAt?new Date(task.completedAt).getTime():NaN;
    return Number.isFinite(completedAt)&&completedAt>=start&&completedAt<=end;
  }).length;
  return departments.map(department=>{
    const currentCompleted=completedBetween(department,weekStart.getTime(),now);
    const previousCompleted=completedBetween(department,previousWeekStart.getTime(),previousCutoff.getTime());
    return{department,currentCompleted,previousCompleted,change:currentCompleted-previousCompleted};
  }).sort((a,b)=>{
    if(options.keepOrder)return 0;
    if(a.change!==b.change)return b.change-a.change;
    if(a.currentCompleted!==b.currentCompleted)return b.currentCompleted-a.currentCompleted;
    return a.department[0].localeCompare(b.department[0]);
  });
};
function DepartmentMarketItem({row,rank,managerName,onOpen}:{row:DepartmentMarketRow;rank:number;managerName:string;onOpen:(department:string)=>void}){
  // One plain number (completed this week) and a quiet change against the same point last week. Nothing is red unless it needs to be.
  const delta=row.currentCompleted-row.previousCompleted;
  const led=managerName&&managerName!=="Not assigned"?`Led by ${managerName}`:"No leader appointed";
  const summary=row.currentCompleted===0&&row.previousCompleted===0?"No completions yet":`${row.currentCompleted} completed this week${delta>0?`, up ${delta}`:delta<0?`, down ${-delta}`:", same as last week"}`;
  return <button type="button" className="fn-row" onClick={()=>onOpen(row.department[0])} aria-label={`${row.department[0]}. ${led}. ${summary}.`}>
    <span className={`fn-icon department-identity-icon ${departmentTone(row.department[0])}`} aria-hidden="true"><DepartmentIcon department={row.department[0]} size={20}/></span>
    <span className="fn-copy"><b>{row.department[0]}</b><small>{led}</small></span>
    {(row.currentCompleted>0||row.previousCompleted>0)&&<span className="fn-trend" aria-hidden="true"><b>{row.currentCompleted}</b>{delta!==0&&<em className={delta>0?"up":"down"}>{delta>0?<ArrowUpRight size={12} strokeWidth={2.6}/>:<ArrowDownRight size={12} strokeWidth={2.6}/>}{Math.abs(delta)}</em>}</span>}
    <ChevronRight className="fn-chevron" size={16} strokeWidth={2.4}/>
  </button>;
}
const objectivePriorityRank:Record<WeeklyObjective["priority"],number>={Critical:0,High:1,Medium:2,Low:3};
const activityTimestamp=(value?:string|number)=>{
  const timestamp=typeof value==="number"?value:new Date(value||"").getTime();
  return Number.isFinite(timestamp)?timestamp:0;
};
const lastSeenFor=(person:User,presence:Record<string,number>)=>Math.max(
  activityTimestamp(presence[person.id]),
  activityTimestamp(person.lastSeenAt),
  activityTimestamp(person.lastLoginAt),
);
const lastActivityLabel=(value?:string|number)=>{
  if(!value)return"No activity recorded";
  const timestamp=typeof value==="number"?value:new Date(value).getTime();
  if(!Number.isFinite(timestamp))return"No activity recorded";
  const minutes=Math.max(0,Math.floor((Date.now()-timestamp)/60_000));
  if(minutes<1)return"Just now";
  if(minutes<60)return`${minutes} ${minutes===1?"minute":"minutes"} ago`;
  const hours=Math.floor(minutes/60);
  if(hours<24)return`${hours} ${hours===1?"hour":"hours"} ago`;
  const days=Math.floor(hours/24);
  if(days<7)return`${days} ${days===1?"day":"days"} ago`;
  return new Date(timestamp).toLocaleDateString([],{day:"numeric",month:"short",year:new Date(timestamp).getFullYear()===new Date().getFullYear()?undefined:"numeric"});
};
// A team lead (someone who leads a team but not a whole function) sees only the weekly objectives of their own team.
// App sets this each render; null means no extra limit.
let objectiveScope:{owner:string;refs:Set<string>;teamIds:Set<string>}|null=null;
// Someone who leads no function or team works from the objectives handed to them. App sets this each render.
let ownObjectivesOnly:string|null=null;
const isOwnObjective=(objective:WeeklyObjective,ref:string)=>(objective.assigneeIds||[]).includes(ref)||objective.managerId===ref||objective.teamLeadId===ref;
const objectivesForUser=(objectives:WeeklyObjective[],user:User,team:User[])=>{
  if(ownObjectivesOnly===user.id)return objectives.filter(objective=>isOwnObjective(objective,user.id)&&(objective.status!=="Complete"||(objective.assigneeIds||[]).includes(user.id)));
  // The CEO sees the major objectives: those owned by the people who report directly to them. With no direct links, everything.
  // Work the CEO has handed to people is always theirs to follow, on top of the major objectives of their direct reports.
  if(accessOf(user)==="Superadmin"){const major=majorObjectives(objectives,team.filter(person=>person.reportsTo===user.id&&person.active!==false).map(person=>person.id));const own=objectives.filter(objective=>objective.managerId===user.id||objective.createdBy===user.id||(objective.assigneeIds||[]).length>0);return [...new Map([...major,...own].map(objective=>[objective.id,objective])).values()]}
  return objectives.filter(objective=>{
     if((objective.assigneeIds||[]).includes(user.id))return true;
     if(objective.status==="Complete")return false;
    if(objective.managerId===user.id)return true;
    if(objectiveScope&&objectiveScope.owner===user.id)return objectiveScope.refs.has(objective.managerId)||Boolean(objective.teamLeadId&&objectiveScope.refs.has(objective.teamLeadId))||Boolean(objective.teamId&&objectiveScope.teamIds.has(objective.teamId));
    const owner=team.find(person=>person.id===objective.managerId);
    return Boolean(user.department&&owner?.department===user.department);
  });
};
type DepartmentHealthPoint={label:string;score:number;event:string;direction:"up"|"down"|"steady";hasProgress?:boolean;future?:boolean};
const departmentHealthCurveFor=(tasks:Task[],now:number,maxHours?:number):DepartmentHealthPoint[]=>{
  return departmentHourlyTrend(tasks,now,maxHours) as DepartmentHealthPoint[];
};
const dayGreeting=()=>{const hour=new Date().getHours();return hour<12?"Good morning":hour<18?"Good afternoon":"Good evening"};
function Avatar({person,size=30}:{person?:User;size?:number}){const [failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[person?.avatarUrl]);return person?.avatarUrl&&!failed?<img className="avatar avatar-image" src={person.avatarUrl} alt={`${person.name}'s profile`} style={{width:size,height:size}} onError={()=>setFailed(true)}/>:<div className="avatar avatar-placeholder" style={{width:size,height:size}} aria-label={`${person?.name||"Team member"} profile placeholder`}><UserRound size={Math.max(14,Math.round(size*.48))} strokeWidth={1.7}/></div>}
function ProjectLogo({project,size=44}:{project:Project;size?:number}){return project.logoUrl?<img className="project-logo" src={project.logoUrl} alt={`${project.name} logo`} style={{width:size,height:size}}/>:<div className="project-logo project-logo-fallback" style={{width:size,height:size}} aria-label={`${project.name} logo fallback`}>{initials(project.name)}</div>}
// The icon for an objective or task is the logo of the project it belongs to; the old default icons are the fallback.
const objectiveAsTask=(objective:WeeklyObjective,projects:Project[]|undefined):Task=>({id:objective.id,title:objective.title,description:objective.description,project:projectOfObjective(objective,projects)?.name||"Assigned work",due:objective.dueDate,priority:objective.priority,status:({"Not started":"Not Started","In progress":"In Progress",Blocked:"Blocked","At risk":"In Progress",Complete:"Completed"} as const)[objective.status],completedAt:objective.completedAt,criteria:[]});
const projectOfObjective=(objective:WeeklyObjective,projects:Project[]|undefined)=>(objective.projectIds||[]).map(id=>(projects||[]).find(project=>project.id===id)).find((project):project is Project=>Boolean(project));
const projectOfTask=(task:Task,projects:Project[]|undefined)=>(projects||[]).find(project=>project.name===task.project);
function AvatarStack({people}:{people:User[]}){return <div className="avatar-stack" aria-label={`${people.length} assigned people`}>{people.slice(0,4).map((person,index)=><span key={person.id} style={{zIndex:4-index}}><Avatar person={person} size={25}/></span>)}{people.length>4&&<span className="avatar-more">+{people.length-4}</span>}</div>}
function useStore<T>(key:string, initial:T, autoPersist=true){
  const [value,setValue]=useState<T>(initial); const [hydrated,setHydrated]=useState(false);
  const skipInitialPersist=useRef(true);
  useEffect(()=>{const controller=new AbortController();fetch(`/api/state/${key}`,{signal:controller.signal}).then(async response=>{if(response.status===404){await fetch(`/api/state/${key}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({value:initial}),signal:controller.signal});return initial}if(!response.ok)throw new Error("Could not load workspace data");return (await response.json()).value as T}).then(next=>{setValue(next);setHydrated(true)}).catch(error=>{if(error?.name!=="AbortError")console.error(error)});return()=>controller.abort()},[key]);
   useEffect(()=>{if(!hydrated||!autoPersist)return;if(skipInitialPersist.current){skipInitialPersist.current=false;return}const timer=window.setTimeout(()=>fetch(`/api/state/${key}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({value})}).then(async response=>{if(!response.ok&&key==="objectives"){const payload=await response.json().catch(()=>({}));window.dispatchEvent(new CustomEvent("ops-save-error",{detail:payload.error||"Your change could not be saved."}))}}).catch(console.error),250);return()=>window.clearTimeout(timer)},[key,value,hydrated,autoPersist]);
  return [value,setValue] as const
}

async function uploadAsset(file:File,kind:"profile"|"project_logo"|"document"|"image"){
  const form=new FormData();form.append("file",file);form.append("kind",kind);
  const response=await fetch("/api/assets",{method:"POST",body:form});
  const text=await response.text();
  let payload:{error?:string;url?:string}={};
  try{payload=JSON.parse(text)}catch{/* not JSON: a proxy or platform error page */}
  if(!response.ok)throw new Error(payload.error||(response.status===413?"That file is too large. Uploads can be up to 4 MB, so zip it, compress it or split it.":`The upload failed (error ${response.status}). Try a smaller file, or try again in a moment.`));
  if(!payload.url)throw new Error("The upload did not finish. Please try again.");
  return payload.url as string;
}

async function uploadZipped(files:File[]){
  const archive=await zipFiles(files);
  return {archive,url:await uploadAsset(archive,"document")};
}

export default function App(){
  if(window.location.pathname==="/setup-account")return <SetupAccount/>;
  return <WorkspaceApp/>;
}

function SetupAccount(){
  const token=new URLSearchParams(window.location.search).get("token")||"";
  const [password,setPassword]=useState("");
  const [confirm,setConfirm]=useState("");
  const [message,setMessage]=useState("");
  const [saving,setSaving]=useState(false);
  const [complete,setComplete]=useState(()=>!token&&window.sessionStorage.getItem("olyxee-account-setup-complete")==="true");
  const submit=async()=>{
    if(!token||saving||complete)return;
    if(password.length<12){setMessage("Use at least 12 characters.");return}
    if(password!==confirm){setMessage("Passwords do not match.");return}
    setSaving(true);
    setMessage("");
    try{
      const response=await fetch("/api/auth/setup-account",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token,password})});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||"Could not set up your account.");
      setPassword("");
      setConfirm("");
      window.sessionStorage.setItem("olyxee-account-setup-complete","true");
      window.history.replaceState(null,"",window.location.pathname);
      setComplete(true);
    }catch(error){
      setMessage(error instanceof Error?error.message:"Could not set up your account. Please try again.");
    }finally{
      setSaving(false);
    }
  };
  return <div className={`login setup-account-screen ${complete?"setup-complete-screen":""}`}>
    {complete?<section className="login-card setup-complete-card" aria-live="polite">
      <div className="login-brand"><img src="/olyxee-logo.png" alt="Olyxee"/><span>Olyxee <em>Ops</em></span></div>
      <span className="workspace-access-label">Account ready</span>
      <h1>Welcome to Olyxee Ops</h1>
      <p>Your password is set. Sign in to open your workspace.</p>
      <a className="btn primary setup-signin-button" href="/sign-in">Go to sign in</a>
    </section>:<form className="login-card setup-form-card" onSubmit={event=>{event.preventDefault();void submit()}}>
      <input className="setup-username" type="email" autoComplete="username" tabIndex={-1} aria-hidden="true" readOnly/>
      <div className="login-brand"><img src="/olyxee-logo.png" alt="Olyxee"/><span>Olyxee <em>Ops</em></span></div>
      <div className="login-rule"><span/></div>
      <span className="workspace-access-label">Secure account setup</span>
      <h1>Create your password</h1>
      <p>Choose a password with at least 12 characters. This invitation link can only be used once.</p>
      <div className="form-grid">
        <label className="form-label">Password<input className="input" type="password" autoComplete="new-password" value={password} onChange={event=>setPassword(event.target.value)} required/></label>
        <label className="form-label">Confirm password<input className="input" type="password" autoComplete="new-password" value={confirm} onChange={event=>setConfirm(event.target.value)} required/></label>
        {message&&<div className="notice" role="alert">{message}</div>}
        <button className="btn primary" type="submit" disabled={saving||!token}>{saving?"Saving…":"Set up account"}</button>
        {!token&&<a className="setup-missing-link" href="/sign-in">Return to sign in</a>}
      </div>
    </form>}
  </div>;
}

function WorkspaceApp(){
  const linkedTaskId=new URLSearchParams(window.location.search).get("task");
  const signOut=async()=>{await fetch("/api/auth/logout",{method:"POST"});window.location.assign("/")};
   const [user,setUser]=useState<User|null>(null); const [view,setView]=useState<View>(linkedTaskId?"Tasks":"Overview"); const [taskId,setTaskId]=useState<string|null>(linkedTaskId); const [projectId,setProjectId]=useState<string|null>(null); const [objectiveId,setObjectiveId]=useState<string|null>(null); const [searchQuery,setSearchQuery]=useState("");
  const [loading,setLoading]=useState(false);
  const org=useOrgAccess(Boolean(user));
  const [roleChangeRef,setRoleChangeRef]=useState<string|null>(null);
  const [feedbackSelection,setFeedbackSelection]=useState<{taskId:string;feedbackId:string}|null>(null);
   const [accountError,setAccountError]=useState("");
   const [onlineUserIds,setOnlineUserIds]=useState<string[]>([]);
    const [presenceLastSeen,setPresenceLastSeen]=useState<Record<string,number>>({});
  const [databasePeople,setDatabasePeople]=useState<DatabasePerson[]|null>(null); const [databasePeopleError,setDatabasePeopleError]=useState("");
   const [tasksRaw,setTasks]=useState<Task[]>(seedTasks); const [cardPerson,setCardPerson]=useState<User|null>(null); const [projectsData,setProjectsData]=useStore<Project[]>("projects",seedProjects); const [audit,setAudit]=useStore<Audit[]>("audit",seedAudit); const [notices,setNotices]=useStore<Notice[]>("notices",seedNotices); const [objectives,setObjectives]=useStore<WeeklyObjective[]>("objectives",seedWeeklyObjectives); const [staffStatuses,setStaffStatuses]=useStore<StaffStatus[]>("staff-statuses",seedStaffStatuses); const [storedDepartments,setDepartmentsData]=useStore<[string,string,string][]>("departments",departments,false); const [teamRaw,setTeam]=useState<User[]>([]);
   const fx=useFunctions(Boolean(user),org.version);
   const hasCalendar=usePersonalCalendarAccess(Boolean(user));
   const team=useMemo(()=>fx.ready?teamRaw.map(person=>{const next=fx.functionOf(person.department);return next===person.department?person:{...person,department:next as string}}):teamRaw,[teamRaw,fx.ready,fx.lookup]);
   const tasks=useMemo(()=>fx.ready?tasksRaw.map(task=>{const names=task.departmentIds?.length?task.departmentIds:task.department?[task.department]:[];if(!names.length)return task;const mapped=mapDepartmentNames(names,name=>fx.storedFunctionOf(name) as string);return{...task,department:mapped[0],departmentIds:mapped}}):tasksRaw,[tasksRaw,fx.ready,fx.lookup]);
   const departmentsData=useMemo<[string,string,string][]>(()=>fx.ready?fx.functions.map(fn=>[fn.name,fn.leader?.name||"Unassigned",fn.description||""] as [string,string,string]):storedDepartments,[fx.ready,fx.functions,storedDepartments]);
   const [notice,setNotice]=useState(""); const [modal,setModal]=useState<"task"|"person"|"blocker"|"project"|"objective"|"department"|null>(null); const [editingPerson,setEditingPerson]=useState<User|undefined>(); const [personDepartment,setPersonDepartment]=useState<string|undefined>(); const [editingObjective,setEditingObjective]=useState<WeeklyObjective|undefined>(); const [profileOpen,setProfileOpen]=useState(false); const [notificationsOpen,setNotificationsOpen]=useState(false); const [seenLiveNotices,setSeenLiveNotices]=useState<string[]>([]); const [settingsOpen,setSettingsOpen]=useState(false); const [departmentId,setDepartmentId]=useState<string|null>(null);
    const active=team.find(person=>person.id===user?.id)||user||emptyUser;
    const displayedStaffStatuses=useMemo<StaffStatus[]>(()=>team.map(person=>{const saved=staffStatuses.find(status=>status.userId===person.id);const online=onlineUserIds.includes(person.id);const away=isOutOfOffice(saved,todayKey(new Date()));return{userId:person.id,outUntil:away?saved?.outUntil:undefined,availability:away?"Out of office":online?(saved?.availability==="Busy"?"Busy":"Available"):"Offline",start:saved?.start||"09:00",end:saved?.end||"17:30",note:saved?.note||"",updatedAt:saved?.updatedAt||""}}),[team,staffStatuses,onlineUserIds]);
    const activeStatus=displayedStaffStatuses.find(status=>status.userId===active.id); const can=(action:string)=>isAdmin(active)||(isManager(active)&&["task","review"].includes(action));
   const managerHealthNotice=useMemo<Notice|null>(()=>{
     if(!isManager(active)||!leadsAUnit(fx.functions,active.id)||!active.department||active.department===UNASSIGNED_DEPARTMENT)return null;
     const departmentWork=tasks.filter(task=>taskDepartments(task).includes(active.department)&&task.status!=="Cancelled");
     const reviewTask=departmentWork.find(task=>task.status==="Submitted for Review");
     const blockedTask=departmentWork.find(task=>task.status==="Blocked");
     if(reviewTask){const id=`health-review-${reviewTask.id}`;return{id,userId:active.id,title:`${active.department} needs your review`,body:`Review “${reviewTask.title}” and leave feedback to keep delivery moving.`,read:seenLiveNotices.includes(id),time:"Live"}}
     if(blockedTask){const id=`health-blocked-${blockedTask.id}`;return{id,userId:active.id,title:`${active.department} needs support`,body:`Help resolve the blocker on “${blockedTask.title}” before delivery drops further.`,read:seenLiveNotices.includes(id),time:"Live"}}
     const recentCompletion=departmentWork.some(task=>task.completedAt&&Date.now()-new Date(task.completedAt).getTime()<8*60*60*1000);
     if(departmentWork.length&&!recentCompletion){const id=`health-momentum-${active.department}`;return{id,userId:active.id,title:`Build momentum in ${active.department}`,body:`No work has been completed in the last 8 hours. Review active work or create the next priority task.`,read:seenLiveNotices.includes(id),time:"Live"}}
     return null;
   },[active.id,active.department,active.role,tasks,seenLiveNotices,fx.functions]);
   // a manager opens the cards of the people they work with, not the whole company
   const openCard=(person:User)=>{if(isAdmin(active)||cardCircle(active,team.filter(isCurrentTeamMember),peopleLedBy(fx,active.id)).has(person.id))setCardPerson(person)};
   const activeNotices=[...(managerHealthNotice?[managerHealthNotice]:[]),...notices.filter(item=>item.userId===active.id&&item.id!==managerHealthNotice?.id)];
   const availableDepartments=departmentsData;
  const intern=employmentOf(active)==="Intern";
  ownObjectivesOnly=fx.ready&&!isAdmin(active)&&!leadsAUnit(fx.functions,active.id)?active.id:null;
  {const ledUnits=fx.functions.flatMap(fn=>[fn,...fn.specialisations]).filter(unit=>unit.leader?.ref===active.id);const leadsWhole=fx.functions.some(fn=>fn.leader?.ref===active.id);
   objectiveScope=!leadsWhole&&ledUnits.length&&accessOf(active)!=="Superadmin"?{owner:active.id,refs:new Set([active.id,...ledUnits.flatMap(unit=>unit.memberRefs)]),teamIds:new Set(ledUnits.map(unit=>unit.id))}:null}
   const hasObjectives=objectives.some(objective=>(objective.assigneeIds||[]).includes(active.id)||objective.managerId===active.id||objective.teamLeadId===active.id);
   const allowed:View[]=intern||accessOf(active)==="Member"?["Home","My Tasks",...(hasObjectives?["Weekly Review" as View]:[]),"People","Projects","Feedback"]:isManager(active)?["Overview","Tasks","Projects","People","Blockers","Weekly Review","Functions","Notifications","Settings"]:["Overview","Tasks","Projects","People","Functions","Blockers","Weekly Review","Notifications","Settings"];
  if(org.canView&&!allowed.includes("Organisation"))allowed.splice(allowed.indexOf("Weekly Review")+1,0,"Organisation");
  const visibleView=allowed.includes(view)?view:(intern||accessOf(active)==="Member"?"Home":"Overview");
      const visibleTasks=accessOf(active)==="Superadmin"
       ? tasks.filter(task=>taskAssignees(task).some(id=>team.some(person=>person.id===id&&isManager(person))))
       : employmentOf(active)==="Intern"?tasks.filter(task=>taskAssignees(task).includes(active.id)):tasks;
  const searchResults=useMemo(()=>{
    const query=searchQuery.trim().toLowerCase(); if(!query)return [];
    const words=query.split(/\s+/); const matches=(text:string)=>words.every(word=>text.toLowerCase().includes(word));
    const scopedPeople=team.filter(person=>isCurrentTeamMember(person)&&(isAdmin(active)||isManager(active)||person.id===active.id||person.reportsTo===active.id));
    const scopedProjects=projectsData.filter(project=>isAdmin(active)||isManager(active)||project.assigneeIds.includes(active.id)||tasks.some(task=>task.project===project.name));
     const results:{id:string;label:string;meta:string;kind:"view"|"task"|"project"|"objective";target:string}[]=[];
    allowed.forEach(item=>{if(matches(`${item} page navigation`))results.push({id:`view-${item}`,label:item,meta:"Navigation",kind:"view",target:item})});
    visibleTasks.forEach(task=>{if(matches(`${task.id} ${task.title} ${task.project} ${task.status} ${task.priority} ${task.description}`))results.push({id:`task-${task.id}`,label:task.title,meta:`${task.id} · ${task.project} · ${task.status}`,kind:"task",target:task.id})});
    scopedProjects.forEach(project=>{if(matches(`${project.name} ${project.description} ${project.status}`))results.push({id:`project-${project.id}`,label:project.name,meta:"Project",kind:"project",target:project.id})});
    scopedPeople.forEach(person=>{if(matches(`${person.name} ${person.email} ${person.department} ${employmentOf(person)} ${accessOf(person)} ${accountOf(person)}`))results.push({id:`person-${person.id}`,label:person.name,meta:`${employmentOf(person)} · ${accessOf(person)} · ${person.department}`,kind:"view",target:"People"})});
    availableDepartments.filter(department=>isAdmin(active)||department[0]===active.department).forEach(department=>{if(matches(department.join(" ")))results.push({id:`department-${department[0]}`,label:department[0],meta:`Function · ${department[1]}`,kind:"view",target:"Functions"})});
      objectivesForUser(objectives,active,team).forEach(objective=>{if(matches(`${objective.title} ${objective.description} ${objective.priority} ${objective.status}`))results.push({id:`objective-${objective.id}`,label:objective.title,meta:`Weekly objective · ${objective.status}`,kind:"objective",target:objective.id})});
    return results.slice(0,8);
  },[searchQuery,allowed,visibleTasks,team,projectsData,objectives,availableDepartments,active]);
 const log=(action:string)=>setAudit(a=>[{id:crypto.randomUUID(),actor:active.name,action,time:"Just now"},...a]);
 const notify=(userId:string,title:string,body:string)=>setNotices(n=>[{id:crypto.randomUUID(),userId,title,body,read:false,time:"Just now"},...n]);
 const flash=(s:string)=>{setNotice(s);setTimeout(()=>setNotice(""),2600)};
 useEffect(()=>{const onRefused=(event:Event)=>{if(accessOf(active)!=="Member")flash(String((event as CustomEvent).detail))};window.addEventListener("ops-save-error",onRefused);return ()=>window.removeEventListener("ops-save-error",onRefused)});
   const refreshPeople=async()=>{
     const response=await fetch("/api/people");
     if(!response.ok)throw new Error("Could not refresh the People directory.");
     const result=await response.json() as {people:DatabasePerson[]};
     setDatabasePeople(result.people);
     setTeam(()=>{const merged:User[]=[...result.people];if(user&&!merged.some(member=>member.id===user.id))merged.unshift(user);return merged});
   };
   const movePersonToDepartment=async(person:User,department:string)=>{
     if(org.enabled){
       if(!org.can("org.approve"))throw new Error("Moving people between functions needs organisational approval authority. Use Propose change on the Organisation page.");
       const chartResponse=await fetch("/api/org/chart");
       const chart=await chartResponse.json();
       const target=(chart.departments||[]).find((item:{id:string;name:string})=>item.name===department);
       if(!chartResponse.ok||!target)throw new Error("That function is not set up in the organisation module.");
       const input={subjectRef:person.id,departmentId:target.id};
       const preview=await fetch("/api/org/changes/preview",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({input})});
       const previewBody=await preview.json();
       if(!preview.ok)throw new Error(previewBody.error||"Could not move this person.");
       const applied=await fetch("/api/org/changes",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({input,expectedVersion:previewBody.version})});
       if(!applied.ok)throw new Error((await applied.json()).error||"Could not move this person.");
       await org.refresh();
       try{await refreshPeople()}catch{}
       log(`Moved ${person.name} to ${department}`);
       flash(`${person.name} added to ${department}.`);
       return;
     }
     if(accessOf(active)!=="Superadmin"||!("source" in person&&person.source==="Supabase"))throw new Error("Only a Superadmin can move a directory person.");
     const response=await fetch(`/api/people/${encodeURIComponent(person.id)}/department`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({department})});
     if(!response.ok)throw new Error((await response.json()).error||"Could not move this person.");
     let refreshed=true;
     try{await refreshPeople()}catch{refreshed=false}
     log(`Moved ${person.name} to ${department}`);
     flash(refreshed?`${person.name} added to ${department}.`:"Person moved, but the roster could not refresh. Reload to see the change.");
   };
  const taskLoadVersion=useRef(0);
  const loadTasks=async(signal?:AbortSignal)=>{
    const version=++taskLoadVersion.current;
    const response=await fetch("/api/tasks",{signal});
    const result=await response.json();
    if(!response.ok)throw new Error(result.error||"Unable to load tasks.");
    if(version===taskLoadVersion.current&&!signal?.aborted)setTasks(result.tasks);
  };
   const deleteTask=async(task:Task)=>{
     const confirmed=window.confirm(`Permanently delete “${task.title}” and remove its progress history? This cannot be undone.`);
     if(!confirmed)return;
     try{
       const response=await fetch(`/api/tasks/${encodeURIComponent(task.id)}`,{method:"DELETE"});
       const result=await response.json();
       if(!response.ok)throw new Error(result.error||"Unable to delete task.");
       taskLoadVersion.current++;
       setTasks(current=>current.filter(item=>item.id!==task.id));
       setTaskId(null);
       flash("Task deleted and progress charts updated.");
     }catch(error){flash(error instanceof Error?error.message:"Unable to delete task.");}
   };
   const updateTask=async(id:string,patch:Partial<Task>)=>{let feedback=typeof (patch as Task&{feedback?:string}).feedback==="string"?(patch as Task&{feedback?:string}).feedback:"";if(["Changes Requested","Completed"].includes(patch.status||"")&&!feedback){feedback=window.prompt(patch.status==="Completed"?"Add your review before approving this work:":"Explain what needs to change:","")?.trim()||"";if(!feedback){flash("Written review feedback is required.");return}}const response=await fetch(`/api/tasks/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:patch.status,feedback,blockerReason:patch.blockerReason||patch.blocker?.reason})});const result=await response.json();if(!response.ok){flash(result.error||"Unable to update task.");return}await loadTasks();flash(patch.status==="Completed"?"Review saved and work approved.":"Task status updated.");};
    const selectView=(v:View)=>{setView(v);setTaskId(null);setFeedbackSelection(null);setProjectId(null);setObjectiveId(null);setDepartmentId(null);setProfileOpen(false);setNotificationsOpen(false);setSearchQuery("");window.scrollTo({top:0,behavior:"smooth"})};
   const openObjective=(id:string)=>{setView("Weekly Review");setTaskId(null);setProjectId(null);setObjectiveId(id);setDepartmentId(null);setProfileOpen(false);setNotificationsOpen(false);setSearchQuery("");window.scrollTo({top:0,behavior:"smooth"})};
  const openDepartment=(department:string)=>{setView("Functions");setTaskId(null);setProjectId(null);setDepartmentId(department);setProfileOpen(false);setNotificationsOpen(false);setSearchQuery("");window.scrollTo({top:0,behavior:"smooth"})};
   const openSearchResult=(result:(typeof searchResults)[number])=>{setSearchQuery("");setFeedbackSelection(null);if(result.kind==="task"){setView("Tasks");setProjectId(null);setTaskId(result.target)}else if(result.kind==="project"){setView("Projects");setTaskId(null);setProjectId(result.target)}else if(result.kind==="objective"){openObjective(result.target)}else selectView(result.target as View)};
  useEffect(()=>{const controller=new AbortController();fetch("/api/me",{signal:controller.signal}).then(async response=>{if(!response.ok)throw new Error((await response.json()).error||"Your account could not be loaded.");return response.json() as Promise<User>}).then(person=>{setUser(person);setTeam([person]);setView(linkedTaskId?"Tasks":"Overview")}).catch(error=>{if(error?.name!=="AbortError")setAccountError(error.message)});return()=>controller.abort()},[]);
  useEffect(()=>{if(!user)return;setLoading(true);const timer=window.setTimeout(()=>setLoading(false),260);return()=>window.clearTimeout(timer)},[user?.id,view,taskId]);
  useEffect(()=>{if(!user)return;const controller=new AbortController();setDatabasePeopleError("");fetch("/api/people",{signal:controller.signal}).then(async response=>{if(!response.ok)throw new Error("Live people records are unavailable");return response.json() as Promise<{people:DatabasePerson[]}>}).then(result=>{setDatabasePeople(result.people);setTeam(()=>{const merged:User[]=[...result.people];if(!merged.some(person=>person.id===user.id))merged.unshift(user);return merged})}).catch(error=>{if(error?.name!=="AbortError")setDatabasePeopleError("Could not load people from Supabase.")});return()=>controller.abort()},[user?.id]);
  useEffect(()=>{
    if(!user)return;
    let stopped=false;
    let pending=false;
    const controller=new AbortController();
    const refresh=async()=>{
      if(pending||document.visibilityState==="hidden")return;
      pending=true;
      try{
        await loadTasks(controller.signal);
      }catch(error){
        if(!stopped)flash(error instanceof Error?error.message:"Unable to load tasks.");
      }finally{pending=false}
    };
    void refresh();
    const timer=window.setInterval(()=>void refresh(),15_000);
    const onFocus=()=>void refresh();
    window.addEventListener("focus",onFocus);
    document.addEventListener("visibilitychange",onFocus);
    return()=>{stopped=true;controller.abort();window.clearInterval(timer);window.removeEventListener("focus",onFocus);document.removeEventListener("visibilitychange",onFocus)};
  },[user?.id]);
   useEffect(()=>{if(!user)return;let cancelled=false;const heartbeat=()=>fetch("/api/presence/heartbeat",{method:"POST"}).then(response=>{if(response.ok&&!cancelled){const now=Date.now();setOnlineUserIds(current=>current.includes(user.id)?current:[...current,user.id]);setPresenceLastSeen(current=>({...current,[user.id]:now}))}}).catch(()=>{});heartbeat();const timer=window.setInterval(heartbeat,30_000);return()=>{cancelled=true;window.clearInterval(timer)}},[user?.id]);
   useEffect(()=>{if(!user||(!isAdmin(active)&&!isManager(active)))return;let cancelled=false;const refreshPresence=()=>fetch("/api/presence").then(async response=>{if(!response.ok)throw new Error("Presence unavailable");return response.json() as Promise<{onlineUserIds:string[];lastSeenByUser?:Record<string,number>}>}).then(result=>{if(!cancelled){setOnlineUserIds(result.onlineUserIds);setPresenceLastSeen(result.lastSeenByUser||{})}}).catch(()=>{});refreshPresence();const timer=window.setInterval(refreshPresence,30_000);return()=>{cancelled=true;window.clearInterval(timer)}},[user?.id,active.role,active.opsRole,active.accessRole]);
    if(accountError)return <div className="login"><div className="login-card workspace-access-state"><div className="login-brand"><img src="/olyxee-logo.png" alt="Olyxee"/><span>Olyxee <em>Ops</em></span></div><div className="login-rule" aria-hidden="true"><span/></div><span className="workspace-access-label">Workspace unavailable</span><h1>We couldn’t open your workspace.</h1><p>Your sign-in was accepted, but your account data could not be loaded. Try signing in again. If it continues, ask your administrator to check your account.</p><button className="btn workspace-access-action" onClick={signOut}>Back to sign in</button></div></div>;
   if(!user)return <div className="login"><div className="login-card"><div className="loading-bar loading-profile-name"/><div className="loading-bar loading-profile-meta"/></div></div>;
  if(loading)return <LoadingShell user={active}/>;
   const selected=visibleTasks.find(t=>t.id===taskId);
   const feedbackTask=feedbackSelection?visibleTasks.find(task=>task.id===feedbackSelection.taskId):undefined;
    const selectedProject=projectId?projectsData.find(project=>project.id===projectId&&(!intern||project.assigneeIds.includes(active.id))):undefined;
    return <div className={`app workspace-shell ${intern?"intern-shell":""}`}>
     <main className="main"><header className="topbar workspace-topbar"><button className="workspace-brand" onClick={()=>selectView("Overview")} aria-label="Open Olyxee Ops overview"><img src="/olyxee-logo.png" alt=""/><b className="workspace-wordmark"><span className="workspace-wordmark-name">Olyxee</span><span className="workspace-wordmark-ops">Ops</span></b></button><div className="global-search"><Search size={15}/><input value={searchQuery} onChange={event=>setSearchQuery(event.target.value)} placeholder="Search the entire workspace…"/>{searchQuery&&<button onClick={()=>setSearchQuery("")}><X size={14}/></button>}{searchQuery&&<div className="search-results">{searchResults.map(result=><button key={result.id} onClick={()=>openSearchResult(result)}><span><b>{result.label}</b><small>{result.meta}</small></span><ChevronRight size={14}/></button>)}{!searchResults.length&&<div className="search-empty">No matching workspace items.</div>}</div>}</div><div className="top-actions"><NotificationPopover notices={activeNotices} open={notificationsOpen} onToggle={()=>{const opening=!notificationsOpen;if(opening){const viewedIds=activeNotices.map(item=>item.id);setNotices(current=>current.map(item=>item.userId===active.id?{...item,read:true}:item));setSeenLiveNotices(current=>[...new Set([...current,...viewedIds])])}setNotificationsOpen(opening);setProfileOpen(false)}}/><ProfilePopover person={active} status={activeStatus} open={profileOpen} onToggle={()=>{setProfileOpen(open=>!open);setNotificationsOpen(false)}} onSettings={()=>{setProfileOpen(false);setSettingsOpen(true)}} onSwitch={()=>{setProfileOpen(false);signOut()}}/></div></header>
       <div className="content workspace-content">
         {intern&&<InternNav feedback={intern?tasks.filter(task=>taskAssignees(task).includes(active.id)).flatMap(task=>(task.updates||[]).filter(isManagerFeedback).filter(update=>feedbackConversation(task,update.id,active.id).status==="Open")).length:0} active={visibleView} onSelect={selectView}/>}
         {notice&&<div className="notice" style={{marginBottom:17}}>{notice}</div>}
         {intern&&feedbackSelection?<div className="workspace-section">
           {feedbackTask?<FeedbackConversation key={`${feedbackTask.id}:${feedbackSelection.feedbackId}`} task={feedbackTask} feedbackId={feedbackSelection.feedbackId} user={active} repositoryUrl={projectsData.find(project=>project.name===feedbackTask.project)?.githubUrl||feedbackTask.githubUrl} refresh={loadTasks} onBack={()=>setFeedbackSelection(null)}/>:<><BackButton className="workspace-back" onClick={()=>setFeedbackSelection(null)} label="Back to Home"/><div className="empty">This feedback is not available in your assigned work.</div></>}
         </div>:selected?<div className="workspace-section">
           <TaskDetail key={selected.id} task={selected} user={active} team={team} projectsData={projectsData} can={can} update={updateTask} refresh={loadTasks} flash={flash} deleteTask={deleteTask} onBack={()=>setTaskId(null)}/>
         </div>:selectedProject?<div className="workspace-section">
           <ProjectDetail functions={fx.functions} user={active} project={selectedProject} tasks={intern?visibleTasks:tasks} objectives={objectives} team={team} onBack={()=>setProjectId(null)} onOpen={setTaskId} onProjectUpdated={updated=>setProjectsData(current=>current.map(project=>project.id===updated.id?updated:project))} onProjectDeleted={id=>{setProjectsData(current=>current.filter(project=>project.id!==id));setProjectId(null)}} onResourceAdded={resource=>setProjectsData(current=>current.map(project=>project.id===projectId?{...project,resources:[...project.resources,resource]}:project))} flash={flash}/>
         </div>:projectId?<div className="workspace-section">
           <BackButton className="workspace-back" onClick={()=>setProjectId(null)} label="Back to projects"/><div className="empty">This project is not available in your assigned work.</div>
         </div>:visibleView==="Overview"||visibleView==="Home"?<UnifiedWorkspace presence={presenceLastSeen} online={onlineUserIds} functions={fx.functions} ceoSchedule={hasCalendar} flash={flash} user={active} team={team} statuses={displayedStaffStatuses} tasks={visibleTasks} allTasks={tasks} projectsData={projectsData} departmentsData={availableDepartments} objectives={objectives} can={can} onOpen={setTaskId} onFeedback={(taskId,feedbackId)=>{setFeedbackSelection({taskId,feedbackId});window.scrollTo({top:0,behavior:"smooth"})}} onProject={setProjectId} onDepartment={openDepartment} onModal={setModal} onEditObjective={objective=>{setEditingObjective(objective);setModal("objective")}} onManage={person=>{if(isManager(active)){openCard(person);return}setEditingPerson(person);setModal("person")}} onView={selectView} onObjective={openObjective}/>:<div className="workspace-section">
           {!(visibleView==="Weekly Review"&&objectiveId)&&<BackButton className="workspace-back" onClick={()=>selectView(intern?"Home":"Overview")} label={`Back to ${intern?"Home":"Overview"}`}/>}
           <ViewContent org={org} functions={fx.functions} refreshFunctions={fx.refresh} onChangeRole={setRoleChangeRef} view={visibleView} user={active} team={team} databasePeople={databasePeople} databasePeopleError={databasePeopleError} presenceLastSeen={presenceLastSeen} onlineUserIds={onlineUserIds} statuses={displayedStaffStatuses} tasks={visibleTasks} allTasks={tasks} projectsData={projectsData} departmentsData={availableDepartments} initialDepartment={departmentId} audit={audit} notices={notices.filter(n=>n.userId===active.id)} objectives={objectives} objectiveId={objectiveId} can={can} onOpen={setTaskId} onProject={setProjectId} onView={selectView} onObjective={openObjective} onEditObjective={objective=>{setEditingObjective(objective);setModal("objective")}} onModal={setModal} onViewCard={openCard} onManage={person=>{if(isManager(active)){openCard(person);return}setPersonDepartment(undefined);setEditingPerson(person);setModal("person")}} onAddPerson={department=>{setEditingPerson(undefined);setPersonDepartment(department);setModal("person")}} onMovePerson={movePersonToDepartment} update={updateTask} setTasks={setTasks} setObjectives={setObjectives} setDepartmentsData={setDepartmentsData} log={log} flash={flash} onSettings={()=>setSettingsOpen(true)}/>
         </div>}
       </div></main>
   {user&&!active.avatarUrl&&<AvatarPrompt name={active.name} onSaved={avatarUrl=>setTeam(all=>all.map(person=>person.id===active.id?{...person,avatarUrl}:person))}/>}
   {roleChangeRef&&<ChangeRoleModal personRef={roleChangeRef} org={org} onClose={()=>setRoleChangeRef(null)} onDone={message=>{setRoleChangeRef(null);flash(message);void refreshPeople().catch(()=>undefined)}}/>}
   {modal==="task"&&<TaskModal functionNames={departmentsData.map(item=>item[0])} user={active} team={team} projects={projectsData} onClose={()=>setModal(null)} onSave={async t=>{const response=await fetch("/api/tasks",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(t)});const result=await response.json();if(!response.ok)throw new Error(result.error||"Unable to assign task. Please try again.");await loadTasks();flash("Task created successfully.");setModal(null)}}/>}
     {modal==="person"&&<PersonModal functionNames={departmentsData.map(item=>item[0])} org={org} onChangeRole={ref=>{setModal(null);setEditingPerson(undefined);setRoleChangeRef(ref)}} user={active} team={team} tasks={tasks} person={editingPerson} lastSeen={editingPerson?lastSeenFor(editingPerson,presenceLastSeen):0} online={Boolean(editingPerson&&onlineUserIds.includes(editingPerson.id))} initialDepartment={personDepartment} onOpenTask={id=>{setModal(null);setEditingPerson(undefined);setPersonDepartment(undefined);setTaskId(id)}} onClose={()=>{setModal(null);setEditingPerson(undefined);setPersonDepartment(undefined)}} onSave={async person=>{const editingLive="source" in person&&person.source==="Supabase";const response=await fetch(editingLive?`/api/people/${person.id}`:"/api/people",{method:editingLive?"PATCH":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(person)});const result=await response.json();if(!response.ok)throw new Error(result.error||`Could not ${editingLive?"update":"add"} this person`);let refreshed=true;try{await refreshPeople()}catch{refreshed=false}log(`${editingLive?"Updated":"Added"} ${person.name}`);flash(refreshed?`${person.name} ${editingLive?"updated":"added to People"}`:"Person saved, but the roster could not refresh. Reload to see the change.");setModal(null);setEditingPerson(undefined);setPersonDepartment(undefined)}}/>}
      {modal==="project"&&<ProjectModal user={active} team={team} onClose={()=>setModal(null)} onSave={async project=>{const response=await fetch("/api/projects",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(project)});const result=await response.json();if(!response.ok){flash(result.error||"Could not create project");return}setProjectsData(current=>current.some(item=>item.id===result.project.id)?current:[...current,result.project]);log(`Created project ${result.project.name}`);result.project.assigneeIds.forEach((id:string)=>notify(id,"Project assigned",`${result.project.name} is now available in Projects.`));flash("Project created");setModal(null)}}/>}
     {modal==="objective"&&<ObjectiveModal objective={editingObjective} meId={active.id} meName={active.name} assignable={objectiveAssignable(active,team,fx.functions)} teams={objectiveTeamChoices(active,fx.functions)} managers={isManager(active)?objectiveOwnerChoices(active,team,fx.functions):[active,...team.filter(person=>isManager(person)&&isCurrentTeamMember(person)&&person.id!==active.id)]} projects={projectsData.filter(project=>project.active)} onClose={()=>{setModal(null);setEditingObjective(undefined)}} onSave={objective=>{if(editingObjective){setObjectives(current=>current.map(item=>item.id===editingObjective.id?{...item,...objective}:item));log(`Updated weekly objective ${objective.title}`);flash("Weekly objective updated")}else{setObjectives(current=>[...current,{...objective,id:`WO-${crypto.randomUUID().slice(0,8)}`,createdBy:active.id,createdDate:currentDate()}]);log(`Created weekly objective ${objective.title}`);flash("Weekly objective created")}setModal(null);setEditingObjective(undefined)}}/>}
  {cardPerson&&<CardViewer key={cardPerson.id} person={cardPerson} title={cardPerson.position&&cardPerson.position!=="Title not set"?cardPerson.position:employmentOf(cardPerson)} level={cardLevel(cardPerson)} department={cardPerson.department&&cardPerson.department!==UNASSIGNED_DEPARTMENT?cardPerson.department:undefined} avatar={<Avatar person={cardPerson} size={96}/>} onClose={()=>setCardPerson(null)} onError={flash}/>}
  {settingsOpen&&<SettingsModal user={active} team={team} setTeam={setTeam} statuses={staffStatuses} setStatuses={setStaffStatuses} tasks={tasks} flash={flash} onClose={()=>setSettingsOpen(false)}/>}
 </div>
}
function LoadingShell({user}:{user:User}){return <div className="app workspace-shell loading-shell"><main className="main"><header className="topbar workspace-topbar loading-topbar"><div className="workspace-brand"><img src="/olyxee-logo.png" alt=""/><span className="loading-bar loading-brand-name"/></div><span className="loading-bar loading-search"/><div className="loading-actions"><span className="loading-bar loading-action"/><span className="loading-bar loading-avatar"/></div></header><div className="content workspace-content"><div className="loading-board"><LoadingWidget area="profile" profile/><LoadingWidget area="tasks" rows={4}/><LoadingWidget area="projects" rows={3}/><LoadingWidget area="departments" rows={3}/><LoadingWidget area="people" rows={3}/><LoadingWidget area="review" rows={3}/></div><span className="sr-only">Loading {user.name}'s workspace</span></div></main></div>}
function LoadingWidget({area,rows=3,profile=false}:{area:string;rows?:number;profile?:boolean}){return <section className={`loading-widget loading-${area}`}>{profile?<div className="loading-profile-body"><span className="loading-bar loading-profile-avatar"/><span className="loading-bar loading-profile-name"/><span className="loading-bar loading-profile-email"/><span className="loading-bar loading-profile-meta"/></div>:<><div className="loading-widget-head"><span className="loading-bar loading-widget-icon"/><span className="loading-bar loading-widget-title"/></div><div className="loading-widget-rows">{Array.from({length:rows},(_,index)=><div className="loading-widget-row" key={index}><span><i className="loading-bar loading-row-title"/><i className="loading-bar loading-row-meta"/></span><i className="loading-bar loading-row-badge"/></div>)}</div></>}</section>}
function InternNav({active,onSelect,feedback=0}:{active:View;onSelect:(view:View)=>void;feedback?:number}){
  const [dismissed,setDismissed]=useState(false);
  const waiting=feedback>0&&active!=="Feedback";
  const items:[View,string,any][]=[["Home","Home",LayoutDashboard],["People","People",Users],["Projects","Projects",BriefcaseBusiness],["Feedback","Feedback",MessageSquare]];
  return <nav className="intern-nav" aria-label="Intern workspace navigation">{items.map(([view,label,Icon])=>{const tab=<button key={view} className={active===view?"active":""} onClick={()=>onSelect(view)}><Icon size={16}/><span>{label}</span>{view==="Feedback"&&feedback>0&&<em className="intern-nav-count">{feedback}</em>}</button>;return view!=="Feedback"?tab:<span key={view} className="intern-nav-feedback">{tab}{waiting&&!dismissed&&<span className="intern-nav-pop" role="status"><button type="button" onClick={()=>onSelect(view)}><b>New feedback</b><small>{feedback===1?"Your manager left a comment":`${feedback} comments are waiting`}</small></button><button type="button" aria-label="Dismiss" onClick={()=>setDismissed(true)}><X size={13}/></button></span>}</span>})}</nav>;
}
function Header({eyebrow,title,subtitle,action}:{eyebrow:string;title:string;subtitle?:string;action?:React.ReactNode}){return <div className="page-head"><div><div className="eyebrow">{eyebrow}</div><h1 className="title">{title}</h1>{subtitle&&<p className="subtitle">{subtitle}</p>}</div>{action}</div>}
function Status({s}:{s:string}){let c=["Completed","Approved","Complete"].includes(s)?"green":["Blocked","Rejected","At risk","Changes Requested"].includes(s)?"red":["Submitted for Review","Pending","In progress"].includes(s)?"amber":"gray";return <span className={`badge ${c}`}>{s}</span>}
function StatusPill({status}:{status?:StaffStatus}){const value=status?.availability||"Offline";return <span className={`availability ${availabilitySlug(value)}`}><i/>{value}{value==="Out of office"&&status?.outUntil?` · back ${shortDay(status.outUntil)}`:""}</span>}
function WorkHoursPill({status}:{status?:StaffStatus}){
  if(status?.availability==="Out of office")return <span className="home-working-hours ooo">Out of office{status.outUntil?` · back ${shortDay(status.outUntil)}`:""}</span>;
  const start=status?.start||"09:00";
  const end=status?.end||"17:30";
  return <span className="home-working-hours">{start}–{end}</span>;
}
function RosterHours({status}:{status?:StaffStatus}){return <span className="department-roster-hours">{status?.start||"09:00"}–{status?.end||"17:30"}</span>}
function ProfilePopover({person,status,open,onToggle,onSettings,onSwitch}:{person:User;status?:StaffStatus;open:boolean;onToggle:()=>void;onSettings:()=>void;onSwitch:()=>void}){const availability=status?.availability||"Offline";return <div className="profile-wrap"><button className="top-profile" aria-expanded={open} aria-haspopup="menu" onClick={onToggle}><Avatar person={person}/><span className="profile-copy"><b>{person.name}</b><small>{accessOf(person)} · {availability}</small></span><ChevronRight className={`profile-chevron ${open?"open":""}`} size={14}/></button>{open&&<div className="profile-menu profile-menu-rich profile-menu-ios" role="menu"><div className="profile-ios-account"><Avatar person={person} size={62}/><b>{person.name}</b><span>{person.email}</span><small><i className={`availability-dot ${availabilitySlug(availability)}`}/>{availability}{availability==="Out of office"&&status?.outUntil?` · back ${shortDay(status.outUntil)}`:""} · {person.department}</small></div><div className="profile-ios-actions"><button role="menuitem" onClick={onSettings}><span className="profile-action-icon"><Settings size={18}/></span><b>Settings</b><ChevronRight size={15}/></button><button role="menuitem" onClick={onSwitch}><span className="profile-action-icon neutral"><LogOut size={18}/></span><b>Switch account</b><ChevronRight size={15}/></button></div></div>}</div>}
function CompactDepartmentHealthChart({curve,label,noTasks=false}:{curve:DepartmentHealthPoint[];label:string;noTasks?:boolean}){
  return <DepartmentTrendChart curve={curve} label={label} noTasks={noTasks} compact/>;
}
// Performance of a function or team is for the people who lead it (and administrators), not for every manager in it.
const leadsAUnit=(functions:FunctionInfo[],ref:string)=>functions.some(fn=>[fn,...fn.specialisations].some(unit=>unit.leader?.ref===ref));
function UnifiedWorkspace({presence,online,functions,ceoSchedule,flash,user,team,statuses,tasks,allTasks,projectsData,departmentsData,objectives,can,onOpen,onFeedback,onProject,onDepartment,onModal,onEditObjective,onManage,onView,onObjective}:{presence:Record<string,number>;online:string[];functions:FunctionInfo[];ceoSchedule:boolean;flash:(message:string)=>void;user:User;team:User[];statuses:StaffStatus[];tasks:Task[];allTasks:Task[];projectsData:Project[];departmentsData:[string,string,string][];objectives:WeeklyObjective[];can:(x:string)=>boolean;onOpen:(id:string)=>void;onFeedback:(taskId:string,feedbackId:string)=>void;onProject:(id:string)=>void;onDepartment:(department:string)=>void;onModal:(x:"task"|"person"|"blocker"|"project"|"objective"|"department"|null)=>void;onEditObjective:(objective:WeeklyObjective)=>void;onManage:(user:User)=>void;onView:(view:View)=>void;onObjective:(id:string)=>void}){
   const [healthNow,setHealthNow]=useState(()=>Date.now());
   useEffect(()=>setHealthNow(Date.now()),[allTasks]);
   useEffect(()=>{const timer=window.setInterval(()=>setHealthNow(Date.now()),60_000);return()=>window.clearInterval(timer)},[]);
  const blocked=tasks.filter(task=>task.status==="Blocked"); const review=tasks.filter(task=>task.status==="Submitted for Review");
  const scopedProjects=projectsData.filter(project=>isAdmin(user)||isManager(user)||project.assigneeIds.includes(user.id)||tasks.some(task=>task.project===project.name));
   const scopedPeople=team.filter(person=>isCurrentTeamMember(person)&&(isAdmin(user)||(isManager(user)?(person.id===user.id||manages(user,person)):person.id===user.id||person.reportsTo===user.id)));
   const directLinks=isManager(user)?[]:team.filter(person=>person.reportsTo===user.id&&person.active!==false&&person.id!==user.id);
   const directMode=directLinks.length>0;
   // The CEO and administrators keep their own view; everyone else sees the people they work closely with.
   const leadershipView=isAdmin(user);
   const homePeople:User[]=leadershipView?(directMode?directLinks:scopedPeople.filter(person=>person.id!==user.id&&isManager(person)).slice(0,4)):(closeColleagues(user,team.filter(isCurrentTeamMember),{unassigned:UNASSIGNED_DEPARTMENT}) as User[]).slice(0,5);
     const scopedObjectives=objectivesForUser(objectives,user,team).slice().sort((a,b)=>
       Number(a.status==="Complete")-Number(b.status==="Complete")
       ||objectivePriorityRank[a.priority]-objectivePriorityRank[b.priority]
       ||a.dueDate.localeCompare(b.dueDate)
     );
  const objectivePeople=(objective:WeeklyObjective)=>team.filter((person,index,people)=>[objective.managerId,objective.createdBy].includes(person.id)&&people.findIndex(candidate=>candidate.id===person.id)===index);
  const visibleDepartments=departmentsData.filter(department=>isAdmin(user)||department[0]===user.department);
   const departmentMarketRows=useMemo(()=>departmentWeeklyPerformance(visibleDepartments,allTasks,healthNow),[visibleDepartments,allTasks,healthNow]);
    const homeDepartmentRows=accessOf(user)==="Superadmin"?departmentMarketRows.slice(0,4):departmentMarketRows;
   // A manager who leads a function with teams (e.g. a VP) sees how each team is doing, one row per team, in a fixed order.
   const ledFunction=isManager(user)?functions.find(fn=>fn.leader?.ref===user.id&&fn.specialisations.length>0):undefined;
   const teamRows=useMemo(()=>ledFunction?teamWeeklyPerformance(ledFunction.specialisations.map(spec=>({name:spec.name,leaderName:spec.leader?.name,leaderRef:spec.leader?.ref,memberRefs:spec.memberRefs,description:spec.description})),allTasks,healthNow) as DepartmentMarketRow[]:[],[ledFunction,allTasks,healthNow]);
   const showTeams=teamRows.length>0;
    const classicManager=isManager(user)&&!showTeams;
   const showPerformance=isAdmin(user)||leadsAUnit(functions,user.id);
   const personalObjectives=!showPerformance;
   const managerFeedback=tasks.flatMap(task=>(task.updates||[]).filter(isManagerFeedback).map(update=>({task,update}))).sort((a,b)=>new Date(b.update.createdAt).getTime()-new Date(a.update.createdAt).getTime());
  const departmentHead=isManager(user)&&user.department&&user.department!==UNASSIGNED_DEPARTMENT;
   const departmentTasks=allTasks.filter(task=>taskDepartments(task).includes(user.department)&&task.status!=="Cancelled");
   const weeklyDepartmentTasks=departmentTasks.filter(task=>task.weeklyCommitment);
    const departmentGoalTasks=weeklyDepartmentTasks;
   const departmentBlocked=departmentGoalTasks.filter(task=>task.status==="Blocked").length;
   const departmentOpen=departmentGoalTasks.filter(task=>task.status!=="Completed").length;
    const departmentReview=departmentGoalTasks.filter(task=>task.status==="Submitted for Review");
      const departmentHealthCurve=useMemo(()=>departmentHealthCurveFor(departmentTasks,healthNow),[departmentTasks,healthNow]);
      const internActivityCurve=useMemo(()=>departmentHealthCurveFor(tasks,healthNow,24),[tasks,healthNow]);
      const internActiveTask=tasks.find(task=>task.status==="In Progress")||tasks.find(task=>!["Completed","Cancelled"].includes(task.status));
     const departmentHealth=departmentHealthCurve[departmentHealthCurve.length-1]?.score??0;
     const departmentHealthState=!departmentTasks.length?"No activity":departmentHealth>=68?"On track":departmentHealth>=44?"Needs attention":"At risk";
    const departmentAction=departmentReview[0]?`Review “${departmentReview[0].title}” and leave feedback now.`:departmentGoalTasks.find(task=>task.status==="Blocked")?`Resolve the blocker on “${departmentGoalTasks.find(task=>task.status==="Blocked")?.title}”.`:departmentOpen===0?`Create the next priority task for ${user.department}.`:`Review active work or create a focused task to lift ${user.department} delivery.`;
  const jobTitle=user.position||(departmentHead?`${user.department} Head`:isManager(user)?"Team Manager":accessOf(user)==="Superadmin"?"Operations Lead":accessOf(user)==="Admin"?"Operations Administrator":`${employmentOf(user)} team member`);
  const welcomeTitle=`${dayGreeting()}, ${user.name.split(" ")[0]}.`;
  const intern=employmentOf(user)==="Intern";
  const managerHasPeople=isManager(user)&&team.some(person=>person.id!==user.id&&manages(user,person)&&isCurrentTeamMember(person));
  const managerPeopleIds=managerHasPeople?new Set(team.filter(person=>person.id!==user.id&&manages(user,person)&&isCurrentTeamMember(person)).map(person=>person.id)):new Set<string>();
  const managerWork=managerHasPeople?tasks.filter(task=>!['Completed','Cancelled'].includes(task.status)&&taskAssignees(task).some(id=>managerPeopleIds.has(id))).slice(0,3):[];
  const showActivity=isAdmin(user)||isManager(user);
  // work a manager hands an intern through a weekly objective reaches them as a task (same record, same checkpoints)
  const assignedAsTasks=intern?scopedObjectives:[];
  const activityCard=<section className="workspace-card workspace-intern-activity" aria-labelledby="intern-activity-title"><div className="workspace-intern-activity-head"><div><span>Last 24 hours</span><h2 id="intern-activity-title">Your work activity</h2><p>New assignments give a small lift. Work progress lifts it further; setbacks show in red.</p></div>{internActiveTask&&<button type="button" onClick={()=>onOpen(internActiveTask.id)}>Update work <ChevronRight size={14}/></button>}</div><CompactDepartmentHealthChart curve={internActivityCurve} label="Your work activity during the last 24 hours" noTasks={!tasks.length}/></section>;
  const peopleCard=<section id="workspace-people" className="workspace-card workspace-people workspace-managers"><div className="workspace-card-head"><div><span className="workspace-icon violet team-icon"><Users size={18}/></span><span className="team-title"><b>{!leadershipView?"Team Directory":directMode?"Direct Reports":"Leadership Team"}</b><small>{homePeople.length} {!leadershipView?homePeople.length===1?"close colleague":"close colleagues":directMode?homePeople.length===1?"person reporting to you":"people reporting to you":homePeople.length===1?"manager":"managers"}</small></span></div><span className="workspace-head-actions">{can("person")&&<button onClick={()=>onModal("person")}><UserPlus size={14}/> Add</button>}<button onClick={()=>onView("People")}>View all <ChevronRight size={13}/></button></span></div><div className="workspace-people-columns" aria-hidden="true"><span>{!leadershipView||directMode?"Person":"Manager"}</span><span>{!leadershipView||directMode?"Role":"Function"}</span><span>{showActivity?"Last active":"Working hours"}</span></div><div className="workspace-list">{homePeople.map(person=>{const status=statuses.find(item=>item.userId===person.id);return <button key={person.id} onClick={()=>{if(isManager(user)||(leadershipView&&!person.directoryOnly))onManage(person);else onView("People")}}><span className="workspace-person-row"><Avatar person={person} size={36}/><span><b>{person.name}</b>{!(!leadershipView||directMode)&&<small>{person.position||"Manager"}</small>}</span></span><span className="workspace-person-detail"><small>{!leadershipView||directMode?"Role":"Function"}</small><b>{!leadershipView||directMode?(person.position||employmentOf(person)):person.department}</b></span>{showActivity?(online.includes(person.id)?<span className="home-last-active on">Online now</span>:<span className="home-last-active">{lastActivityLabel(lastSeenFor(person,presence))}</span>):<WorkHoursPill status={status}/>}</button>})}{homePeople.length===0&&<div className="workspace-empty">{!leadershipView?"Nobody else is in your function yet.":directMode?"No direct reports.":"No managers available."}</div>}</div></section>;
  return <div className={`workspace-board ${intern?"workspace-board-member":""}`}>
    <div className="workspace-stack workspace-stack-summary">
    <GreetingToast message={welcomeTitle}/>
    <section id="workspace-overview" className="workspace-card workspace-welcome me-card">
      <IdCard person={user} title={jobTitle||employmentOf(user)} level={cardLevel(user)} department={user.department&&user.department!==UNASSIGNED_DEPARTMENT?user.department:undefined} avatar={<Avatar person={user} size={96}/>} onError={flash}/>
    </section>
    {accessOf(user)==="Member"&&!intern&&peopleCard}
    </div>
    <div className="workspace-stack workspace-stack-work">
    <div className={ceoSchedule&&accessOf(user)!=="Superadmin"?"workspace-calendar-stack":"workspace-passthrough"}>{ceoSchedule&&<CeoSchedule flash={flash}/>}{!ceoSchedule&&!isManager(user)&&<section id="workspace-tasks" className="workspace-card workspace-tasks workspace-tasks-ios"><div className="workspace-card-head"><div><span className="workspace-icon blue"><ClipboardList size={17}/></span><span><b>{accessOf(user)==="Member"?"Your tasks":"Tasks"}</b><small>{tasks.filter(task=>!["Completed","Cancelled"].includes(task.status)).length+assignedAsTasks.filter(objective=>objective.status!=="Complete").length} active</small></span></div><span className="workspace-head-actions">{accessOf(user)!=="Member"&&can("task")&&<button onClick={()=>onModal("task")}><Plus size={14}/> New</button>}<button onClick={()=>onView(accessOf(user)==="Member"?"My Tasks":"Tasks")}>View all <ChevronRight size={13}/></button></span></div><div className="workspace-list">{tasks.filter(task=>!["Completed","Cancelled"].includes(task.status)).slice(0,3).map(task=><button className={`workspace-home-task workspace-task-${task.status.toLowerCase().replace(/\s+/g,"-")}${overdueClass(task)}`} key={task.id} onClick={()=>onOpen(task.id)}>{(()=>{const project=projectOfTask(task,projectsData);return project?<span className="workspace-home-task-icon objective-project-icon" title={project.name}><ProjectLogo project={project} size={36}/></span>:<span className="workspace-home-task-icon"><ClipboardList size={16}/></span>})()}<span className="workspace-home-task-copy"><b>{task.title}</b><small>{task.project} · {isOverdueTask(task)?"Overdue · ":""}Due {task.due}</small><span><em>{task.code||task.id}</em>{task.githubUrl&&<em className="workspace-github-meta"><Github size={11}/> GitHub</em>}</span></span><span className="workspace-home-task-state"><OverdueBadge task={task}/><Status s={task.status}/><ChevronRight size={15}/></span></button>)}{assignedAsTasks.filter(objective=>objective.status!=="Complete").map(objective=>{const project=projectOfObjective(objective,projectsData);const from=team.find(person=>person.id===objective.managerId);return <button className="workspace-home-task" key={objective.id} onClick={()=>onObjective(objective.id)}>{project?<span className="workspace-home-task-icon objective-project-icon" title={project.name}><ProjectLogo project={project} size={36}/></span>:<span className="workspace-home-task-icon"><ClipboardList size={16}/></span>}<span className="workspace-home-task-copy"><b>{objective.title}</b><small>{project?`${project.name} · `:""}Due {objective.dueDate}{from?` · from ${from.name.split(" ")[0]}`:""}</small></span><span className="workspace-home-task-state"><Status s={objective.status}/><ChevronRight size={15}/></span></button>})}{!tasks.filter(task=>!["Completed","Cancelled"].includes(task.status)).length&&!assignedAsTasks.some(objective=>objective.status!=="Complete")&&<div className="workspace-empty">You are all caught up. No active tasks.</div>}</div></section>}</div>
    {intern&&activityCard}
    {accessOf(user)==="Member"?!intern&&<section id="workspace-feedback" className="workspace-card workspace-feedback">
      <div className="workspace-card-head"><div><span className="workspace-icon amber"><MessageSquare size={17}/></span><span><b>Manager feedback</b><small>{managerFeedback.length?"Latest guidance on your work":"Nothing new yet"}</small></span></div><span className="workspace-feedback-count">{managerFeedback.length}</span></div>
      <div className="workspace-list">{managerFeedback.slice(0,6).map(({task,update})=>{
        const responseStatus=feedbackConversation(task,update.id,user.id).status;
        return <button key={update.id} onClick={()=>employmentOf(user)==="Intern"?onFeedback(task.id,update.id):onOpen(task.id)}><span><b>{task.title}</b><small>{update.type} · {update.authorName}</small><p>{update.message}</p>{employmentOf(user)==="Intern"&&<span className="workspace-feedback-state">{responseStatus==="Open"?"Awaiting response":responseStatus}</span>}</span><ChevronRight size={14}/></button>;
      })}{!managerFeedback.length&&<div className="workspace-empty">Manager comments and review feedback will appear here.</div>}</div>
    </section>:<section id="workspace-projects" className="workspace-card workspace-projects">
      <div className="workspace-card-head"><div><span className="workspace-icon amber"><BriefcaseBusiness size={17}/></span><b>Projects</b></div>{isAdmin(user)&&<span className="workspace-head-actions"><button onClick={()=>onModal("project")}><Plus size={14}/> New</button></span>}</div>
      <div className="workspace-project-grid">{scopedProjects.slice(0,6).map(project=><button key={project.id} onClick={()=>onProject(project.id)} title={`Open ${project.name}`}><ProjectLogo project={project} size={72}/><b>{project.name}</b></button>)}{!scopedProjects.length&&<div className="workspace-empty">No assigned projects.</div>}</div>
    </section>}
     </div>
     {accessOf(user)!=="Member"&&<div className="workspace-stack workspace-stack-operations">
    {peopleCard}
     {showPerformance&&accessOf(user)!=="Superadmin"&&<section id="workspace-departments" className={`workspace-card workspace-departments${classicManager?"":" fn-card"}`}>
       {classicManager?<><div className="workspace-card-head">
          <div><span className={`workspace-icon teal${isManager(user)?` department-identity-icon ${departmentTone(user.department)}`:""}`}>{isManager(user)?<DepartmentIcon department={user.department} size={17}/>:<Building2 size={17}/>}</span><span><b>{isManager(user)?"Function health":accessOf(user)==="Superadmin"?(homeDepartmentRows.length?`Top ${homeDepartmentRows.length} functions`:"Functions"):"Functions"}</b>{!isManager(user)&&<small className="workspace-department-period">This week · compared with the same point last week</small>}</span></div>
         <span className="workspace-head-actions">{isAdmin(user)&&<button onClick={()=>onModal("department")}><Plus size={14}/> New</button>}<button onClick={()=>isManager(user)?onDepartment(user.department):onView("Functions")}>{isManager(user)?"View function":"View all"} <ChevronRight size={13}/></button></span>
       </div></>
       :<header className="fn-head"><div><h2>{showTeams?"Teams":accessOf(user)==="Superadmin"&&homeDepartmentRows.length?`Top ${homeDepartmentRows.length} functions`:"Functions"}</h2><p>Completed this week, compared with the same point last week</p></div>
         <span className="fn-head-actions">{isAdmin(user)&&<button type="button" className="fn-plus" aria-label="New function" onClick={()=>onModal("department")}><Plus size={18} strokeWidth={2.4}/></button>}<button type="button" className="fn-link" onClick={()=>showTeams?onDepartment(ledFunction!.name):onView("Functions")}>View all <ChevronRight size={14} strokeWidth={2.4}/></button></span></header>}
        {classicManager?<div className="manager-health-card"><button type="button" className="manager-health-open" onClick={()=>onDepartment(user.department)}><span><b>{user.department}</b><small className={`manager-health-state ${departmentHealthState.toLowerCase().replace(/\s+/g,"-")}`}>{departmentHealthState}</small></span><ChevronRight size={15}/></button><CompactDepartmentHealthChart curve={departmentHealthCurve} label={`${user.department} hourly delivery health: ${departmentHealthState}`} noTasks={!departmentTasks.length}/><button type="button" className="manager-health-action" onClick={()=>departmentReview[0]?onOpen(departmentReview[0].id):onModal("task")}><AlertTriangle size={16}/><span><small>Recommended next action</small><b>{departmentAction}</b></span><ChevronRight size={15}/></button></div>
         :<div className="fn-list">
           {(showTeams?teamRows:homeDepartmentRows).map((row,index)=>{
             const leaderName=row.department[1]&&row.department[1]!=="Unassigned"?row.department[1]:undefined;
             const manager=leaderName?undefined:team.find(person=>isManager(person)&&accountOf(person)==="Active"&&person.department===row.department[0]);
             const managerName=leaderName||manager?.name||"Not assigned";
             return <DepartmentMarketItem key={row.department[0]} row={row} rank={index+1} managerName={managerName} onOpen={showTeams?()=>onDepartment(ledFunction!.name):onDepartment}/>;
           })}
           {!showTeams&&!homeDepartmentRows.length&&<div className="workspace-empty">No functions to rank.</div>}
         </div>}
     </section>}
    </div>}
      {!intern&&(accessOf(user)!=="Member"||scopedObjectives.length>0)&&<section id="workspace-review" className="workspace-card workspace-review workspace-review-home">
        <div className="workspace-card-head review-home-head"><div><span className="workspace-icon review-home-icon"><FileCheck2 size={17}/></span><span className="review-home-title"><b>{managerHasPeople?"Assigned work":personalObjectives?"Weekly objectives":"Weekly review"}</b><small>{managerHasPeople?"Objectives from leadership and tasks for your people":`${scopedObjectives.length} ${scopedObjectives.length===1?"objective":"objectives"}${personalObjectives?" assigned to you":accessOf(user)==="Superadmin"?" across all functions":user.department&&user.department!==UNASSIGNED_DEPARTMENT?` for ${user.department}`:""}`}</small></span></div><span className="workspace-head-actions"><button className={ceoSchedule?"review-view-all":undefined} onClick={()=>managerHasPeople?onView("Tasks"):onView("Weekly Review")}>{managerHasPeople?"View tasks":"View all"} <ChevronRight size={13}/></button>{managerHasPeople&&<button onClick={()=>onModal("task")}><Plus size={14}/> New task</button>}{!managerHasPeople&&!personalObjectives&&(isAdmin(user)||isManager(user))&&<button onClick={()=>onModal("objective")}><Plus size={14}/> Add objective</button>}</span></div>
        <div className="review-home-objective-list">
             {scopedObjectives.slice(0,ceoSchedule?1:2).map(objective=>{const responsible=objectivePeople(objective);const owner=team.find(person=>person.id===objective.managerId);return <div className={`review-objective-row review-objective-${objective.status.toLowerCase().replace(/\s+/g,"-")}`} key={objective.id}><button type="button" className="review-objective-open" onClick={()=>onObjective(objective.id)} aria-label={`Open objective ${objective.title}, ${owner?.department||"unassigned"} function`}>{(()=>{const project=projectOfObjective(objective,projectsData);return project?<span className="review-objective-marker objective-project-icon" title={project.name}><ProjectLogo project={project} size={36}/></span>:<span className={`review-objective-marker department-identity-icon ${departmentTone(owner?.department)}`} title={owner?.department||"Unassigned function"}><DepartmentIcon department={owner?.department} size={19}/></span>})()}<span className="review-objective-copy"><b>{objective.title}</b><span className="review-objective-details"><i className={`review-objective-priority priority-${objective.priority.toLowerCase()}`}>{objective.priority}</i><small>Due {objective.dueDate}</small></span>{owner&&<span className="review-objective-owner"><span className="review-objective-owner-avatar"><Avatar person={owner} size={24}/></span><span><small>Owner</small><strong>{owner.name}</strong></span></span>}</span><span className="review-objective-meta">{responsible.length>0&&<span className="review-objective-people" aria-label={`Responsible: ${responsible.map(person=>person.name).join(", ")}`}>{responsible.slice(0,3).map(person=><span key={person.id} title={person.name}><Avatar person={person} size={29}/></span>)}</span>}<span className="workspace-objective-state">{objective.status}</span><ChevronRight className="review-objective-chevron" size={16}/></span></button>{(accessOf(user)==="Superadmin"||objective.managerId===user.id)&&<button type="button" className="review-objective-edit" aria-label={`Edit ${objective.title}`} title="Edit objective" onClick={()=>onEditObjective(objective)}><Pencil size={14}/></button>}</div>})}
          {!scopedObjectives.length&&!managerHasPeople&&<div className="review-home-empty">{accessOf(user)==="Superadmin"?"No weekly objectives have been created yet.":personalObjectives?"Nothing has been assigned to you yet.":"No weekly objectives assigned."}</div>}
          {managerHasPeople&&<div className="workspace-list manager-work-queue">{managerWork.map(task=><button key={task.id} onClick={()=>onOpen(task.id)}><span><b>{task.title}</b><small>{task.status}{task.assignee?` · ${team.find(person=>person.id===task.assignee)?.name||"Assigned"}`:""}</small></span><Status s={task.status}/><ChevronRight size={14}/></button>)}{!managerWork.length&&<div className="review-home-empty">No tasks yet. Create a task for your people.</div>}</div>}
       </div>
     </section>}
  </div>
}
 function InternTaskBoard({tasks,onOpen,projects}:{tasks:Task[];onOpen:(id:string)=>void;projects?:Project[]}){
   const [filter,setFilter]=useState("All");
   const groups=["Not Started","In Progress","Blocked","Changes Requested","Submitted for Review","Completed"];
   const visible=filter==="All"?tasks:tasks.filter(task=>task.status===filter);
   return <div className="intern-task-board"><div className="intern-filter-row">{["All",...groups].map(item=><button key={item} className={filter===item?"active":""} onClick={()=>setFilter(item)}>{item}<span>{item==="All"?tasks.length:tasks.filter(task=>task.status===item).length}</span></button>)}</div><div className="intern-task-list">{visible.map(task=><button key={task.id} className={overdueClass(task).trim()} onClick={()=>onOpen(task.id)}>{(()=>{const project=projectOfTask(task,projects);return project?<span className="objective-project-icon small" title={project.name}><ProjectLogo project={project} size={30}/></span>:null})()}<span className="intern-task-copy"><small>{task.project} · {isOverdueTask(task)?"Overdue · ":""}Due {task.due}</small><b>{task.title}</b></span><OverdueBadge task={task}/><Status s={task.status}/><ChevronRight size={15}/></button>)}{!visible.length&&<div className="empty"><strong>No tasks in this view</strong>Your assigned work will appear here.</div>}</div></div>;
 }
  function InternFeedback({tasks,onOpen:_onOpen}:{tasks:Task[];onOpen:(id:string)=>void}){
    const [selectedId,setSelectedId]=useState<string|null>(null);
    const formatDuration=(hours:number)=>hours<1?"Under 1 hour":hours<24?`${Math.max(1,Math.round(hours))} hours`:`${Math.max(1,Math.round(hours/24))} ${Math.round(hours/24)===1?"day":"days"}`;
    const approved=tasks.filter(task=>task.status==="Completed"&&task.completedAt).map(task=>{const review=[...(task.updates||[])].reverse().find(update=>update.type==="Review feedback"&&["Manager","Admin","Superadmin"].includes(update.authorRole));if(!review)return null;const started=new Date(task.createdDate||task.startDate||review.createdAt).getTime();const completed=new Date(task.completedAt!).getTime();const due=new Date(`${task.due}T23:59:59`).getTime();const elapsedHours=Math.max(0,(completed-started)/3_600_000);const allowedHours=Math.max(1,(due-started)/3_600_000);const ratio=elapsedHours/allowedHours;const grade=ratio<=.6?"A":ratio<=.85?"B":ratio<=1?"C":ratio<=1.25?"D":"E";return{task,review,elapsedHours,grade}}).filter(Boolean) as {task:Task;review:NonNullable<Task["updates"]>[number];elapsedHours:number;grade:string}[];
    approved.sort((a,b)=>new Date(b.task.completedAt!).getTime()-new Date(a.task.completedAt!).getTime());
    const selected=approved.find(item=>item.task.id===selectedId);
     if(selected)return <div className="feedback-detail-page"><BackButton className="workspace-back" onClick={()=>setSelectedId(null)} label="Back to feedback"/><Header eyebrow="Approved work" title="Feedback details" subtitle="Your final manager review and completion result."/><div className="feedback-detail"><header><span className="feedback-detail-check"><Check size={20}/></span><div><small>Work approved</small><h2>{selected.task.title}</h2><p>{selected.task.project}</p></div><span className={`intern-speed-grade grade-${selected.grade.toLowerCase()}`}><small>Speed</small><b>{selected.grade}</b></span></header><section><span>Manager feedback</span><blockquote>{selected.review.message}</blockquote><small>Reviewed by {selected.review.authorName}</small></section><dl><div><dt>Completion time</dt><dd>{formatDuration(selected.elapsedHours)}</dd></div><div><dt>Approved on</dt><dd>{new Date(selected.task.completedAt!).toLocaleDateString()}</dd></div><div><dt>Due date</dt><dd>{new Date(`${selected.task.due}T00:00:00`).toLocaleDateString()}</dd></div><div><dt>Final result</dt><dd>Approved</dd></div></dl></div></div>;
    return <><Header eyebrow="Completed work" title="Feedback" subtitle="Your approved tasks, manager feedback, and completion-speed grades."/><div className="intern-updates intern-approved-feedback">{approved.map(({task,review,elapsedHours,grade})=><button key={task.id} onClick={()=>setSelectedId(task.id)}><span className="intern-update-mark approved"><Check size={16}/></span><span className="intern-approved-copy"><span className="intern-approved-heading"><b>{task.title}</b><strong>Work approved</strong></span><p>{review.message}</p><span className="intern-feedback-meta"><small>{review.authorName}</small><small><Clock3 size={12}/> Completed in {formatDuration(elapsedHours)}</small></span></span><span className={`intern-speed-grade grade-${grade.toLowerCase()}`}><small>Speed</small><b>{grade}</b></span></button>)}{!approved.length&&<div className="empty"><strong>No approved work yet</strong>Your final manager feedback and completion grade will appear here after a task is approved.</div>}</div></>;
 }
 function InternProjectFinder({projects,leads,onOpen}:{projects:Project[];leads:(project:Project)=>boolean;onOpen:(id:string)=>void}){
   return <div className="intern-project-finder"><Header eyebrow="Your projects" title="Projects" subtitle=""/><div className="intern-project-grid">{projects.map(project=>leads(project)?<button type="button" className="intern-project-card" key={project.id} onClick={()=>onOpen(project.id)}><ProjectLogo project={project} size={72}/><b>{project.name}</b></button>:<a className="intern-project-card" key={project.id} href={project.githubUrl} target="_blank" rel="noreferrer"><ProjectLogo project={project} size={72}/><b>{project.name}</b></a>)}{!projects.length&&<div className="intern-project-empty"><strong>No projects yet</strong></div>}</div></div>;
 }
 function ViewContent(p:{org:OrgAccess;functions:FunctionInfo[];refreshFunctions:()=>Promise<void>;onChangeRole:(ref:string)=>void;view:View;user:User;team?:User[];databasePeople:DatabasePerson[]|null;databasePeopleError:string;presenceLastSeen:Record<string,number>;onlineUserIds:string[];statuses:StaffStatus[];tasks:Task[];allTasks:Task[];projectsData:Project[];departmentsData:[string,string,string][];initialDepartment?:string|null;audit:Audit[];notices?:Notice[];objectives:WeeklyObjective[];objectiveId?:string|null;can:(x:string)=>boolean;onOpen:(id:string)=>void;onProject:(id:string)=>void;onView:(v:View)=>void;onObjective:(id:string)=>void;onEditObjective:(objective:WeeklyObjective)=>void;onSettings:()=>void;onModal:(x:"task"|"person"|"blocker"|"project"|"objective"|"department"|null)=>void;onManage:(u:User)=>void;onViewCard:(person:User)=>void;onAddPerson:(department:string)=>void;onMovePerson:(person:User,department:string)=>Promise<void>;update:(id:string,x:Partial<Task>)=>void;setTasks:React.Dispatch<React.SetStateAction<Task[]>>;setObjectives:React.Dispatch<React.SetStateAction<WeeklyObjective[]>>;setDepartmentsData:React.Dispatch<React.SetStateAction<[string,string,string][]>>;log:(s:string)=>void;flash:(s:string)=>void}){
       const {view,user,tasks,audit}=p; const today=new Date().toISOString().slice(0,10); const mine=tasks.filter(t=>t.assignee===user.id); const [peopleFilter,setPeopleFilter]=useState<"All"|"Employee"|"Intern">("All");const [peopleQuery,setPeopleQuery]=useState(""); const [selectedDepartment,setSelectedDepartment]=useState<string|null>(p.initialDepartment||null); const [editingDepartment,setEditingDepartment]=useState<[string,string,string]|null>(null);
       const [departmentModalOpen,setDepartmentModalOpen]=useState(false);
       const [peoplePickerOpen,setPeoplePickerOpen]=useState(false);
       const [deletingDepartment,setDeletingDepartment]=useState(false);
       const orgPost=async (url:string,method:string,body:Record<string,unknown>)=>{const response=await fetch(url,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||"The change could not be saved.");return result};
       const saveDepartment=async (value:{name:string;leaderRef:string;description:string})=>{
         if(!p.org.can("org.approve"))throw new Error("Only people with organisational approval authority can manage functions.");
         let version=(await (await fetch("/api/org/me")).json()).version as number;
         const info=editingDepartment?p.functions.find(fn=>fn.name===editingDepartment[0]):undefined;
         let id=info?.id;
         if(info){
           if(value.name!==info.name||value.description!==(info.description||"")){version=(await orgPost(`/api/org/functions/${info.id}`,"PATCH",{name:value.name,description:value.description,expectedVersion:version})).version}
         }else{
           const created=await orgPost("/api/org/functions","POST",{name:value.name,description:value.description,expectedVersion:version});id=created.id;version=created.version;
         }
         const currentLeader=info?.leader?.ref||"";
         if(id&&value.leaderRef&&value.leaderRef!==currentLeader)await orgPost("/api/org/changes","POST",{input:{subjectRef:value.leaderRef,leadOfAdd:[id]},expectedVersion:version});
         else if(id&&!value.leaderRef&&currentLeader)await orgPost("/api/org/changes","POST",{input:{subjectRef:currentLeader,leadOfRemove:[id]},expectedVersion:version});
         await p.org.refresh();await p.refreshFunctions();
         setSelectedDepartment(value.name);
         p.log(`${editingDepartment?"Updated":"Created"} function ${value.name}`);
         p.flash(`Function ${editingDepartment?"updated":"created"}.`);
         setDepartmentModalOpen(false);
         setEditingDepartment(null);
       };
       const removeDepartment=async (name:string)=>{
         if(!p.org.can("org.approve")||deletingDepartment)return;
         const info=p.functions.find(fn=>fn.name===name);
         if(!info||!window.confirm(`Archive “${name}”? People, tasks and history are kept. A function can only be archived when nobody is assigned to it.`))return;
         setDeletingDepartment(true);
         try{
           const version=(await (await fetch("/api/org/me")).json()).version as number;
           await orgPost(`/api/org/functions/${info.id}`,"PATCH",{active:false,expectedVersion:version});
           await p.org.refresh();await p.refreshFunctions();
           setSelectedDepartment(null);
           p.log(`Archived function ${name}`);
           p.flash("Function archived. People, tasks and history were preserved.");
         }catch(error){p.flash(error instanceof Error?error.message:"Could not archive this function.");}
         finally{setDeletingDepartment(false);}
       };
  if(view==="Overview"){
    const commitments=tasks.filter(t=>t.weeklyCommitment);
    const delivered=commitments.filter(t=>t.status==="Completed");
    const review=commitments.filter(t=>t.status==="Submitted for Review");
    const blocked=commitments.filter(t=>t.status==="Blocked");
    const active=commitments.filter(t=>!["Completed","Cancelled"].includes(t.status));
    const completion=commitments.length?Math.round(delivered.length/commitments.length*100):0;
     const overdue=active.filter(t=>t.due<today&&!blocked.includes(t)&&!review.includes(t));
     const attention=(user.role==="Super Admin"?[...blocked,...review,...overdue]:[...blocked,...review,...active.filter(t=>!blocked.includes(t)&&!review.includes(t))])
      .sort((a,b)=>a.due.localeCompare(b.due)).slice(0,5);
    const owner=(id?:string)=>id?((p.team||users).find(u=>u.id===id)?.name||"Unassigned"):"Unassigned";
     const myObjectives=p.objectives.filter(o=>user.role==="Super Admin"||o.managerId===user.id);
      if(user.role==="Manager"){
        const directReports=(p.team||[]).filter(person=>employmentOf(person)==="Intern"&&manages(user,person)&&isCurrentTeamMember(person));
        const decisions=[...blocked,...review].sort((a,b)=>a.due.localeCompare(b.due)).slice(0,4);
        const completeObjectives=myObjectives.filter(objective=>objective.status==="Complete").length;
         const openCommitments=commitments.filter(task=>!["Completed","Cancelled"].includes(task.status));
         const teamActiveWork=directReports.reduce((total,person)=>total+p.allTasks.filter(task=>task.assignee===person.id&&!["Completed","Cancelled"].includes(task.status)).length,0);
        return <div className="manager-overview"><Header eyebrow="Manager overview" title={`Good morning, ${user.name.split(" ")[0]}.`} subtitle="Your priorities, team delivery, and decisions that need attention."/>
           <div className="manager-signal-row">
             <div className="panel manager-signal manager-signal-primary"><div className="stat-label">Team delivery</div><div className="manager-signal-value">{completion}<span>%</span></div><div className="manager-progress"><i style={{width:`${completion}%`}}/></div><div className="stat-note">{delivered.length} of {commitments.length} weekly commitments delivered</div></div>
             <div className="panel manager-signal"><div className="stat-label">Your objectives</div><div className="manager-signal-value">{completeObjectives}<span> / {myObjectives.length}</span></div><div className="stat-note">complete this week</div></div>
             <div className={`panel manager-signal ${decisions.length?"manager-signal-attention":""}`}><div className="stat-label">Needs a decision</div><div className="manager-signal-value">{decisions.length}</div><div className="stat-note">{decisions.length?"blocked or awaiting review":"Nothing waiting"}</div></div>
           </div>
           <div className="manager-overview-grid">
             <div className="manager-overview-main">
                {myObjectives.length>0&&<div className="panel manager-priority"><div className="panel-head"><span><span className="panel-kicker">This week</span><span className="panel-title">Your objectives</span></span></div><div className="list">{myObjectives.map(objective=><button className="row overview-row manager-objective-row" key={objective.id} onClick={()=>p.onObjective(objective.id)}><span className={`manager-objective-marker manager-objective-${objective.status.toLowerCase().replace(/\s+/g,"-")}`}/><div className="row-main"><div className="row-title">{objective.title}</div><div className="row-meta">{objective.priority} priority · Due {objective.dueDate}</div></div><Status s={objective.status}/><ChevronRight size={14}/></button>)}</div></div>}
               <div className="panel manager-decisions"><div className="panel-head"><span><span className="panel-kicker">Keep moving</span><span className="panel-title">Needs your decision</span></span><span className="mono">{decisions.length} {decisions.length===1?"item":"items"}</span></div><div className="list">{decisions.map(task=><button className="row overview-row" key={task.id} onClick={()=>p.onOpen(task.id)}><div className="row-main"><div className="row-title">{task.title}</div><div className="row-meta">{owner(task.assignee)} · {task.project} · Due {task.due}</div></div><Status s={task.status}/><ChevronRight size={14}/></button>)}{!decisions.length&&<div className="empty"><strong>Nothing waiting</strong>No blockers or reviews need your decision.</div>}</div></div>
             </div>
             <div className="manager-overview-side">
               <div className="panel manager-delivery"><div className="panel-head"><span><span className="panel-kicker">Delivery summary</span><span className="panel-title">Commitments</span></span><span className="mono">{openCommitments.length} open</span></div><div className="manager-delivery-rows"><div><span>Completed</span><strong>{delivered.length}</strong></div><div><span>In review</span><strong>{review.length}</strong></div><div><span>Blocked</span><strong>{blocked.length}</strong></div></div></div>
               <div className="panel manager-staff"><div className="panel-head"><span><span className="panel-kicker">Team today</span><span className="panel-title">Direct reports</span></span><button className="panel-link" onClick={()=>p.onView("People")}>Open staff <ChevronRight size={13}/></button></div><div className="manager-staff-total"><strong>{teamActiveWork}</strong><span>active {teamActiveWork===1?"task":"tasks"} across {directReports.length} {directReports.length===1?"person":"people"}</span></div><div className="list">{directReports.map(person=>{const status=p.statuses.find(item=>item.userId===person.id);const activeWork=p.allTasks.filter(task=>task.assignee===person.id&&!["Completed","Cancelled"].includes(task.status)).length;return <div className="row" key={person.id}><div className="inline"><Avatar person={person}/><div><div className="row-title">{person.name}</div><div className="row-meta">{activeWork} active {activeWork===1?"task":"tasks"}</div></div></div><WorkHoursPill status={status}/></div>})}{!directReports.length&&<div className="empty"><strong>No staff assigned</strong>Your direct reports will appear here.</div>}</div></div>
             </div>
           </div>
        </div>;
      }
    return <><Header eyebrow={user.role==="Super Admin"?"Executive summary":"Operating pulse"} title={user.role==="Super Admin"?"Operating summary":`Good morning, ${user.name.split(" ")[0]}.`} subtitle={user.role==="Super Admin"?"Manager priorities, delivery health, and exceptions requiring an executive decision.":"A clear read on commitments, delivery, and where attention is needed."}/>
      <div className="grid stats overview-stats">
         <div className="panel stat"><div className="stat-label">Weekly commitments</div><div className="stat-num">{commitments.length}</div><div className="stat-note">Current commitments scoped to you</div></div>
        <div className="panel stat"><div className="stat-label">Delivered</div><div className="stat-num">{delivered.length}<span className="stat-denom"> / {commitments.length}</span></div><div className="stat-note">approved with evidence</div></div>
        <div className="panel stat"><div className="stat-label">Review decisions</div><div className="stat-num">{review.length}</div><div className="stat-note">waiting for a decision</div></div>
        <div className="panel stat"><div className="stat-label">Blocked</div><div className="stat-num">{blocked.length}</div><div className="stat-note">{blocked.length?"requires a decision":"no active blockers"}</div></div>
      </div>
        {myObjectives.length>0&&<div className="panel objective-priority"><div className="panel-head"><span className="panel-title">Weekly priorities</span><span className="mono">{myObjectives.length} objectives</span></div><div className="list">{myObjectives.map(o=><div className="row" key={o.id}><div className="row-main"><div className="row-title">{o.title}</div><div className="row-meta">{user.role==="Super Admin"?owner(o.managerId):"Assigned to you"} · Due {o.dueDate}</div></div><Status s={o.status}/></div>)}</div></div>}
        <div className="overview-progress panel"><div><div className="panel-title">Current delivery</div><div className="row-meta">{delivered.length} of {commitments.length} weekly commitments delivered</div></div><strong>{completion}%</strong><div className="delivery-track"><span style={{width:`${completion}%`}}/></div></div>
       <div className="grid cols overview-columns">
        <div className="panel"><div className="panel-head"><span className="panel-title">{user.role==="Super Admin"?"Executive attention":"Next attention"}</span><span className="mono">{attention.length} items</span></div><div className="list">{attention.map(t=><button className="row overview-row" key={t.id} onClick={()=>p.onOpen(t.id)}><div className="row-main"><div className="row-title">{t.title}</div><div className="row-meta">{t.project} · {owner(t.assignee)} · Due {t.due}</div></div><Status s={t.status}/><ChevronRight size={14}/></button>)}{!attention.length&&<div className="empty">No commitments need executive attention.</div>}</div></div>
         <div className="panel"><div className="panel-head"><span className="panel-title">Decision queue</span><span className="badge amber">{review.length} awaiting</span></div><div className="list">{review.slice(0,4).map(t=><button className="row overview-row" key={t.id} onClick={()=>p.onOpen(t.id)}><div className="row-main"><div className="row-title">{t.title}</div><div className="row-meta">{t.id} · {owner(t.assignee)} · {t.pr?"Evidence linked":"Evidence missing"}</div></div><ChevronRight size={14}/></button>)}{!review.length&&<div className="empty">No review decisions waiting.</div>}</div></div>
      </div>
    </>;
  }
    if(view==="My Tasks"&&employmentOf(user)==="Intern")return <><Header eyebrow="My work" title="My Tasks" subtitle="Only work assigned to you, grouped by its current stage."/><InternTaskBoard projects={p.projectsData} tasks={[...mine.filter(task=>task.status!=="Cancelled"),...objectivesForUser(p.objectives,user,p.team||users).map(objective=>objectiveAsTask(objective,p.projectsData))]} onOpen={id=>p.objectives.some(objective=>objective.id===id)?p.onObjective(id):p.onOpen(id)}/></>;
    if(view==="Tasks"&&accessOf(user)==="Member")return <><Header eyebrow="My work" title="Assigned tasks" subtitle="Open a task to view its brief, submit your pull request, or read Manager feedback."/><div className="panel"><div className="workspace-list">{mine.filter(task=>task.status!=="Cancelled").map(task=><button className={`workspace-task-${task.status.toLowerCase().replace(/\s+/g,"-")}`} key={task.id} onClick={()=>p.onOpen(task.id)}><span><b>{task.title}</b><small>{task.project} · Due {task.due}</small></span><Status s={task.status}/></button>)}{!mine.filter(task=>task.status!=="Cancelled").length&&<div className="workspace-empty">No tasks have been assigned to you.</div>}</div></div></>;
    if(view==="Feedback"&&employmentOf(user)==="Intern")return <InternFeedback tasks={mine} onOpen={p.onOpen}/>;
   if(view==="Tasks")return <><Header eyebrow="Work registry" title="Tasks" subtitle={isAdmin(user)?"The complete delivery record across Olyxee.":`Work for ${user.department}.`} action={p.can("task")&&<button className="btn primary" onClick={()=>p.onModal("task")}><Plus size={14}/> New task</button>}/><TaskList tasks={tasks} projects={p.projectsData} {...p}/></>;
    if(view==="Projects"){const leadsProject=(project:Project)=>(project.teamIds||[]).some(id=>{const fn=p.functions.find(item=>item.id===id);return Boolean(fn&&[fn,...fn.specialisations].some(unit=>unit.leader?.ref===user.id))});const assigned=p.projectsData.filter(project=>isAdmin(user)||isManager(user)||project.assigneeIds.includes(user.id)||leadsProject(project)||mine.some(task=>task.project===project.name&&task.status!=="Cancelled"));if(employmentOf(user)==="Intern")return <InternProjectFinder projects={assigned} leads={leadsProject} onOpen={p.onProject}/>;const canSeeAll=isAdmin(user)||isManager(user);return <><Header eyebrow="Delivery map" title="Projects" subtitle={canSeeAll?"All active project workspaces and ownership.":"Projects connected to your assigned tasks."} action={isAdmin(user)&&<button className="btn primary" onClick={()=>p.onModal("project")}><Plus size={14}/> Create project</button>}/><div className="project-intro"><span><b>{assigned.length}</b> active workspaces</span><span>Open a project for delivery context, people, and resources.</span></div><div className="grid project-grid">{assigned.map((project,i)=>{const people=project.assigneeIds.map(id=>(p.team||users).find(person=>person.id===id&&isCurrentTeamMember(person))).filter(Boolean) as User[];return <button className="panel project-card" key={project.id} onClick={()=>p.onProject(project.id)}><div className="project-card-top"><div className="inline"><ProjectLogo project={project}/><div className="eyebrow">{String(i+1).padStart(2,"0")} / workspace</div></div><Status s={project.status}/></div><div className="task-title">{project.name}</div><p className="project-description">{project.description}</p><div className="project-card-people"><AvatarStack people={people}/><span>{people.length} assigned {people.length===1?"person":"people"}</span></div><div className="project-card-foot"><span>View project</span><ChevronRight size={15}/></div></button>})}{!assigned.length&&<div className="empty">{canSeeAll?"No projects are available yet.":"No projects are connected to your tasks yet."}</div>}</div></>;}
     if(view==="People"){
          // Everyone can look anyone up. Opening a full profile stays with administrators and managers who may see it.
          const privileged=isAdmin(user)||isManager(user);
          const circle=isManager(user)?cardCircle(user,((p.databasePeople||p.team||users) as User[]).filter(isCurrentTeamMember),peopleLedBy({functions:p.functions},user.id)):null;
          const canOpen=(person:User)=>circle?circle.has(person.id):privileged&&!person.directoryOnly;
          // The server lists the most recently signed-in first; anyone online right now moves to the very top.
          const directory=((p.databasePeople||p.team||users) as User[]).filter(isCurrentTeamMember).slice().sort((x,y)=>Number(p.onlineUserIds.includes(y.id))-Number(p.onlineUserIds.includes(x.id)));
          
       const employees=directory.filter(person=>employmentOf(person)==="Employee"); const interns=directory.filter(person=>employmentOf(person)==="Intern");
       const query=peopleQuery.trim().toLowerCase();
       const people=directory.filter(person=>(peopleFilter==="All"||employmentOf(person)===peopleFilter)&&(!query||`${person.name} ${person.email} ${person.position||""} ${person.department||""}`.toLowerCase().includes(query)));
          return <><Header eyebrow="Team directory" title="People" subtitle={privileged?"People, access, and recent activity.":"Everyone at Olyxee. Tap an email to copy it."} action={<>{p.org.canView&&<button type="button" className="org-chart-card" onClick={()=>p.onView("Organisation")}><span className="org-chart-card-icon" aria-hidden="true"><Network size={20}/></span><span className="org-chart-card-text"><b>Organisation chart</b><small>See who reports to whom</small></span><ChevronRight size={17} aria-hidden="true"/></button>}{accessOf(user)==="Superadmin"&&<button type="button" className="org-chart-card" onClick={()=>p.onView("Functions")}><span className="org-chart-card-icon functions" aria-hidden="true"><Building2 size={20}/></span><span className="org-chart-card-text"><b>Top functions</b><small>How each function is doing</small></span><ChevronRight size={17} aria-hidden="true"/></button>}{p.can("person")&&<button className="btn primary" onClick={()=>p.onModal("person")}><UserPlus size={14}/> Add {isManager(user)?"staff member":"person"}</button>}</>}/>
       <div className="people-summary people-segments" role="group" aria-label="Filter people">
         <button type="button" className={peopleFilter==="All"?"active":""} aria-pressed={peopleFilter==="All"} onClick={()=>setPeopleFilter("All")}>Everyone <strong>{p.databasePeople?directory.length:"—"}</strong></button>
         <button type="button" className={peopleFilter==="Employee"?"active":""} aria-pressed={peopleFilter==="Employee"} onClick={()=>setPeopleFilter("Employee")}>Employees <strong>{p.databasePeople?employees.length:"—"}</strong></button>
         <button type="button" className={peopleFilter==="Intern"?"active":""} aria-pressed={peopleFilter==="Intern"} onClick={()=>setPeopleFilter("Intern")}>Interns <strong>{p.databasePeople?interns.length:"—"}</strong></button>
       </div>{!p.databasePeople&&!p.databasePeopleError&&<div className="people-filter-note">Loading people…</div>}
        {p.databasePeopleError&&<div className="notice staff-database-notice">{p.databasePeopleError}</div>}
        <label className="people-search"><Search size={15} aria-hidden="true"/><input type="search" value={peopleQuery} onChange={event=>setPeopleQuery(event.target.value)} placeholder="Search by name, email, title or function" aria-label="Search people"/></label>
          <div className="panel table-wrap"><table className="table people-table">
            <thead><tr><th>Name</th><th>Email</th><th>Job title</th>{privileged&&<><th>Last active</th><th aria-label="Employee card"></th></>}</tr></thead>
            <tbody>{people.map(person=>{
              const databasePerson="source" in person&&person.source==="Supabase";
              const online=p.onlineUserIds.includes(person.id);
              const lastActivity=lastSeenFor(person,p.presenceLastSeen);
              const activityText=online?"Online now":person.hasOpsAccess===false?"No Ops access":lastActivityLabel(lastActivity);
              return <tr key={person.id}>
                <td><button className={`people-profile-link${canOpen(person)?"":" static"}`} aria-disabled={!canOpen(person)} onClick={()=>{if(canOpen(person))p.onManage(person)}}><Avatar person={person}/><span><b>{person.name}</b>{databasePerson&&(person as DatabasePerson).employmentStatus&&employmentOf(person)==="Intern"&&<small>Intern · {(person as DatabasePerson).employmentStatus}</small>}</span></button></td>
                <td className="people-email">{person.email?<CopyEmail email={person.email} name={person.name} onError={p.flash}/>:<span className="muted">No email recorded</span>}</td>
                <td>{person.position&&person.position!=="Title not set"?person.position:<span className="muted">Title not set</span>}</td>
                {privileged&&<>
                <td><span className={`people-presence ${online?"online":""}`} title={lastActivity?`Last active ${new Date(lastActivity).toLocaleString()}`:activityText}>{online&&<i aria-hidden="true"/>}{activityText}</span>{!online&&lastActivity>0&&<small className="people-access-note">{new Date(lastActivity).toLocaleString([],{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})}</small>}{person.hasOpsAccess&&(person.opsActive===false||accountOf(person)==="Suspended")&&<small className="people-access-note">Sign-in suspended</small>}</td>
                <td>{canOpen(person)&&<button type="button" className="people-card-button" onClick={()=>p.onViewCard(person)} aria-label={`Show ${person.name}’s employee card`} title="Employee card"><IdCardGlyph size={19} aria-hidden="true"/></button>}</td>
                </>}
              </tr>;
            })}</tbody>
          </table>{!people.length&&<div className="empty"><strong>No people found</strong>Try another search or filter.</div>}</div></>;
     }
    if(view==="Functions"){
      const directory=(p.team||users).filter(person=>isCurrentTeamMember(person));
        const visibleDepartments=p.departmentsData.filter(d=>isAdmin(user)||d[0]===user.department);
       const departmentEditor=departmentModalOpen&&p.org.can("org.approve")&&<DepartmentModal key={editingDepartment?.[0]||"new"} managers={directory.filter(person=>employmentOf(person)==="Employee"&&accountOf(person)==="Active")} existing={p.departmentsData} initial={editingDepartment||undefined} onClose={()=>{setDepartmentModalOpen(false);setEditingDepartment(null)}} onSave={saveDepartment}/>;
       const departmentTasks=(name:string)=>p.allTasks.filter(task=>taskDepartments(task).includes(name)&&task.status!=="Cancelled");
       // Administrators see a function's leadership layer: leaders and the core team, not interns, unless the intern leads a unit or reports directly to the viewer.
       const leaderRefs=new Set(p.functions.flatMap(fn=>[fn.leader?.ref,...fn.specialisations.map(spec=>spec.leader?.ref)]).filter((ref):ref is string=>Boolean(ref)));
       const departmentPeople=(name:string)=>directory.filter(person=>person.department===name&&(!isAdmin(user)||employmentOf(person)!=="Intern"||leaderRefs.has(person.id)||person.reportsTo===user.id));
     if(selectedDepartment){
       const department=visibleDepartments.find(d=>d[0]===selectedDepartment);
        if(!department)return <div className="empty"><strong>Function not found</strong><button className="btn" onClick={()=>setSelectedDepartment(null)}>Back to functions</button></div>;
       const departmentTaskList=departmentTasks(selectedDepartment);
          const managerIds=directory.filter(person=>person.department===selectedDepartment&&isManager(person)).map(person=>person.id);
          const departmentObjectives=objectivesForUser(p.objectives,user,directory).filter(objective=>managerIds.includes(objective.managerId));
          const departmentMemberList=departmentPeople(selectedDepartment);
       if(isManager(user))return <ManagerDepartmentDetail user={user} department={department} tasks={departmentTaskList} objectives={departmentObjectives} team={directory} onBack={()=>p.onView("Overview")} onOpen={p.onOpen}/>;
        return <div className="department-detail">
           <BackButton className="department-back" onClick={()=>setSelectedDepartment(null)} label="Back to functions"/>
            <Header eyebrow="Function workspace" title={selectedDepartment} subtitle={`Lead: ${department[1]} · ${department[2]}`}/>
             {p.org.can("org.approve")&&<div className="department-detail-actions"><button type="button" className="btn" onClick={()=>{setEditingDepartment(department);setDepartmentModalOpen(true)}}><Pencil size={14}/> Edit function / leader</button><button type="button" className="btn danger" disabled={deletingDepartment} onClick={()=>void removeDepartment(department[0])}><Trash2 size={14}/>{deletingDepartment?"Archiving…":"Archive function"}</button></div>}
            <DepartmentHealthPanel departmentName={selectedDepartment} tasks={departmentTaskList}/>
            <div className="grid cols department-insights department-insights-clean">
              <section className="panel"><div className="panel-head"><span><span className="panel-kicker">Monday–Sunday</span><span className="panel-title">Weekly goals</span></span><span className="mono">{departmentObjectives.length} recorded</span></div><div className="list">{departmentObjectives.map(objective=><div className="row" key={objective.id}><div className="row-main"><div className="row-title">{objective.title}</div><div className="row-meta">{objective.priority} priority · Due {objective.dueDate}</div></div><Status s={objective.status}/></div>)}{!departmentObjectives.length&&<div className="empty"><strong>No weekly goals</strong>No manager goal is assigned to this function for the week.</div>}</div></section>
               <section className="panel department-roster"><div className="panel-head"><span><span className="panel-kicker">Function roster</span><span className="panel-title">People working here</span></span><span className="mono">{departmentMemberList.length} people</span></div>{accessOf(user)==="Superadmin"&&<div className="department-roster-actions"><button type="button" className="btn primary" onClick={()=>p.onAddPerson(selectedDepartment)}><UserPlus size={14}/> Create person</button><button type="button" className="btn" onClick={()=>setPeoplePickerOpen(true)}><Users size={14}/> Add existing person</button></div>}<div className="list">{departmentMemberList.map(person=><div className="row" key={person.id}><div className="inline"><Avatar person={person}/><div><div className="row-title">{person.name}</div><div className="row-meta">{person.position||employmentOf(person)} · {accessOf(person)}</div></div></div><div className="department-roster-row-end">{person.active===false?<span className="badge gray">Inactive</span>:<RosterHours status={p.statuses.find(status=>status.userId===person.id)}/>} {accessOf(user)==="Superadmin"&&<button type="button" className="btn" onClick={()=>p.onManage(person)} aria-label={`View or edit ${person.name}`}>Edit <ChevronRight size={13}/></button>}</div></div>)}{!departmentMemberList.length&&<div className="empty"><strong>No people here yet</strong>{accessOf(user)==="Superadmin"?"Create a person or add someone from the People directory.":"No people are assigned to this function."}</div>}</div></section>
            </div>
             {departmentEditor}
              {peoplePickerOpen&&accessOf(user)==="Superadmin"&&<DepartmentPeoplePicker department={selectedDepartment} hasManager={(p.team||[]).some(person=>person.active!==false&&isManager(person)&&person.department===selectedDepartment)} people={(p.team||[]).filter(person=>person.active!==false&&person.department!==selectedDepartment&&"source" in person&&person.source==="Supabase")} onClose={()=>setPeoplePickerOpen(false)} onMove={async person=>{await p.onMovePerson(person,selectedDepartment);setPeoplePickerOpen(false)}} onCreate={()=>{setPeoplePickerOpen(false);p.onAddPerson(selectedDepartment)}}/>}
       </div>;
     }
         if(isManager(user)){
           const d=visibleDepartments[0]; if(!d)return <><Header eyebrow="Your team" title="Function" subtitle="No function has been assigned to your account."/><div className="panel empty"><strong>No function assigned</strong>Ask an administrator to assign your manager account to a function.</div></>;
            const departmentTaskList=departmentTasks(d[0]); const staff=departmentPeople(d[0]); const active=departmentTaskList.filter(task=>!["Completed","Cancelled"].includes(task.status)); const completed=departmentTaskList.filter(task=>task.status==="Completed").length; const blocked=active.filter(task=>task.status==="Blocked").length; const reviews=active.filter(task=>task.status==="Submitted for Review").length; const overdue=active.filter(task=>task.due<currentDate()).length; const completion=departmentTaskList.length?Math.round(completed/departmentTaskList.length*100):0;
            return <><Header eyebrow="Your team" title="Function" subtitle="A focused view of the function you lead and the work that needs your attention."/><button className="panel manager-department-card" onClick={()=>setSelectedDepartment(d[0])}><div className="manager-department-main"><span className={`department-identity-icon department-card-icon ${departmentTone(d[0])}`}><DepartmentIcon department={d[0]} size={22}/></span><div><div className="eyebrow">Your assigned function</div><h2>{d[0]}</h2><p>{d[2]}</p></div><span className="manager-department-open">View function <ChevronRight size={16}/></span></div><div className="manager-department-health"><div><span>Delivery health</span><strong>{completion}%</strong><div className="department-progress"><span style={{width:`${completion}%`}}/></div></div><div><span>Your staff</span><strong>{staff.length}</strong><small>direct reports</small></div><div><span>Active work</span><strong>{active.length}</strong><small>{overdue} overdue</small></div><div className={reviews?"attention":""}><span>Needs review</span><strong>{reviews}</strong><small>awaiting decision</small></div><div className={blocked?"danger":""}><span>Blocked</span><strong>{blocked}</strong><small>needs support</small></div></div></button></>;
         }
          return <><Header eyebrow="Organisation" title="Functions" subtitle="Explore functional teams, responsibilities, objectives and delivery progress." action={p.org.can("org.approve")&&<button type="button" className="btn primary" onClick={()=>{setEditingDepartment(null);setDepartmentModalOpen(true)}}><Plus size={14}/> Add function</button>}/><div className="department-grid">{visibleDepartments.map(d=>{
        const departmentTaskList=departmentTasks(d[0]); const people=departmentPeople(d[0]); const {open,blocked,completionPercent}=functionDelivery(departmentTaskList); const completion=completionPercent??0;
            return <button className="panel department-card department-card-open" key={d[0]} onClick={()=>setSelectedDepartment(d[0])}><div className="department-card-head"><span className={`department-identity-icon department-card-icon ${departmentTone(d[0])}`}><DepartmentIcon department={d[0]} size={21}/></span><div><div className="eyebrow">Function</div><div className="task-title">{d[0]}</div></div><ChevronRight size={16}/></div><div className="row-meta">{d[1]&&d[1]!=="Unassigned"?<>Lead · {d[1]}{p.functions.find(fn=>fn.name===d[0])?.leader?.title?` · ${p.functions.find(fn=>fn.name===d[0])?.leader?.title}`:""}</>:"No leader appointed"}</div>{!!p.functions.find(fn=>fn.name===d[0])?.specialisations.length&&<div className="row-meta">{p.functions.find(fn=>fn.name===d[0])?.specialisations.map(spec=>spec.name).join(" · ")}</div>}{departmentTaskList.length>0&&<div className="department-meter"><span style={{width:`${completion}%`}}/></div>}<div className="department-card-stats">{departmentTaskList.length?<span><b>{completion}%</b> complete</span>:<span>No measurable work yet</span>}<span><b>{open}</b> open</span><span className={blocked?"metric-alert":""}><b>{blocked}</b> blocked</span><span><b>{people.length}</b> {people.length===1?"person":"people"}</span></div></button>;
        })}</div>{!visibleDepartments.length&&<div className="empty"><strong>No functions yet</strong>Add a function to get started.</div>}{departmentEditor}</>;
   }
  if(view==="Blockers")return <><Header eyebrow="Needs a decision" title="Blockers" subtitle="Surface constraints early. Resolve or replan with context."/><div className="panel table-wrap"><table className="table"><thead><tr><th>Task</th><th>Blocker</th><th>Owner</th><th>Action</th></tr></thead><tbody>{tasks.filter(t=>t.status==="Blocked").map(t=><tr key={t.id}><td><b>{t.title}</b><br/><span className="muted">{t.id}</span></td><td>{t.blocker?.reason}</td><td>{users.find(u=>u.id===t.assignee)?.name}</td><td><button className="btn" onClick={()=>p.onOpen(t.id)}>Open task</button></td></tr>)}</tbody></table></div></>;
 if(view==="Organisation")return <OrgView org={p.org} onChangeRole={p.onChangeRole} flash={p.flash} avatars={Object.fromEntries(p.team.filter(person=>person.avatarUrl).map(person=>[person.id,person.avatarUrl as string]))}/>;
  if(view==="Weekly Review")return <Review objectives={p.objectives} objectiveId={p.objectiveId} team={p.team||users} tasks={p.tasks} projects={p.projectsData} user={user} onBack={()=>p.onView(employmentOf(user)==="Intern"?"Home":"Overview")} onShowList={()=>p.onView("Weekly Review")} onOpenTask={p.onOpen} onOpenProject={p.onProject} onObjective={p.onObjective} onEditObjective={p.onEditObjective} setObjectives={p.setObjectives} flash={p.flash}/>;
 if(view==="Notifications")return <><Header eyebrow="Updates" title="Notifications" subtitle="The decisions and changes that need your attention."/><div className="panel"><div className="list">{(p.notices||[]).map(n=><div className="row" key={n.id}><div className="inline"><div className="avatar" style={{background:n.title.includes("blocked")?"#f4e4e1":"#e6efe9"}}>O</div><div><div className="row-title">{n.title}</div><div className="row-meta">{n.body} · {n.time}</div></div></div><ChevronRight size={15}/></div>)}{!(p.notices||[]).length&&<div className="empty">No notifications.</div>}</div></div></>;
  if(view==="Integrations")return <><Header eyebrow="Data connections" title="Integrations" subtitle="Live services connected to Olyxee Ops."/><div className="panel"><div className="list">{[["Ops database","Accounts, sessions, projects, tasks, and workspace data"],["People database","Employees, interns, functions, and reporting lines"]].map(connection=><div className="row" key={connection[0]}><div className="inline"><div className="avatar">{connection[0][0]}</div><div><div className="row-title">{connection[0]}</div><div className="row-meta">{connection[1]}</div></div></div><span className="badge green">Connected</span></div>)}</div></div></>;
 if(view==="Audit Log")return <><Header eyebrow="Traceability" title="Audit Log" subtitle="Every important change has an actor and a timestamp."/><div className="panel table-wrap"><table className="table"><thead><tr><th>Event</th><th>Actor</th><th>When</th></tr></thead><tbody>{audit.map(event=><tr key={event.id}><td>{event.action}</td><td>{event.actor}</td><td className="mono">{event.time}</td></tr>)}</tbody></table>{!audit.length&&<div className="empty">No audit events recorded.</div>}</div></>;
   return <><Header eyebrow="Workspace controls" title="Settings" subtitle="Olyxee Ops database configuration and workspace status."/><div className="panel detail-section" style={{maxWidth:680}}><h3>Data storage</h3><div className="row"><div><b>Ops database</b><div className="row-meta">Accounts and operational workspace data</div></div><span className="badge green">Connected</span></div><div className="row"><div><b>People database</b><div className="row-meta">Employee and intern directory</div></div><span className="badge green">Connected</span></div><div className="row"><div><b>Tasks</b><div className="row-meta">{tasks.length} current records</div></div></div></div></>;
}
function DepartmentTrendChart({curve,label,noTasks=false,compact=false}:{curve:DepartmentHealthPoint[];label:string;noTasks?:boolean;compact?:boolean}){
  const x=(index:number)=>54+index*(520/Math.max(1,curve.length-1));
  const y=(score:number)=>176-score*1.45;
  const labelsToShow=compact?new Set([0,Math.floor((curve.length-2)/2),curve.length-2]):null;
  return <div className={`department-trend-chart${compact?" department-trend-compact":""}`}>
     <div className="department-trend-plot"><svg viewBox="0 0 600 216" preserveAspectRatio="xMidYMid meet" role="img" aria-label={`${label}: ${curve[curve.length-1]?.score??0} out of 100${noTasks?", no tasks recorded":""}`}>
       {[100,75,50,25,0].map(value=><g key={value} aria-hidden="true"><line className="department-trend-gridline" x1="54" y1={y(value)} x2="574" y2={y(value)}/><text className="department-trend-axis" x="8" y={y(value)+4}>{value}</text></g>)}
       {curve.slice(1).map((point,index)=>{const previous=curve[index];const tone=point.direction==="up"?"up":point.direction==="down"||!point.hasProgress?"no-progress":"steady";return <line key={`${point.label}-${index}`} className={`department-trend-segment ${tone}`} x1={x(index)} y1={y(previous.score)} x2={x(index+1)} y2={y(point.score)}><title>{point.label}: {point.event} · score {point.score}</title></line>})}
       {curve.slice(1).map((point,index)=>(!labelsToShow||labelsToShow.has(index))&&<text className="department-trend-axis department-trend-day" key={`${point.label}-${index}`} aria-hidden="true" x={x(index+1)} y="207" textAnchor={compact&&index===curve.length-2?"end":compact&&index===0?"start":"middle"}>{point.label}</text>)}
     </svg></div>
     {noTasks&&<p className="department-trend-note">No tasks or progress recorded yet. The trend starts at zero.</p>}
  </div>;
}
function DepartmentHealthPanel({departmentName,tasks}:{departmentName:string;tasks:Task[]}){
  const curve=departmentDailyTrend(tasks,Date.now()) as DepartmentHealthPoint[];
  const score=curve[curve.length-1]?.score??0;
  const state=!tasks.length?"No activity":score>=68?"On track":score>=44?"Needs attention":"At risk";
  return <section className="admin-department-health" aria-labelledby="admin-department-health-title">
    <div className="admin-department-health-head"><div><span className="panel-kicker">Last 7 days · delivery and activity</span><h2 id="admin-department-health-title">Delivery health</h2><p>Assignments give a small lift; work progress and delivery lift it more. Red shows setbacks or inactivity.</p></div><div className="admin-department-health-score"><strong>{score}</strong><span>/ 100</span><small className={`manager-detail-state ${state.toLowerCase().replace(/\s+/g,"-")}`}>{state}</small></div></div>
    <DepartmentTrendChart curve={curve} label={`${departmentName} delivery health`} noTasks={!tasks.length}/>
  </section>;
}
function ManagerDepartmentDetail({user,department,tasks,objectives,team,onBack,onOpen}:{user:User;department:[string,string,string];tasks:Task[];objectives:WeeklyObjective[];team:User[];onBack:()=>void;onOpen:(id:string)=>void}){
  const curve=departmentDailyTrend(tasks,Date.now()) as DepartmentHealthPoint[];
  const departmentMembers=team.filter(person=>person.department===department[0]&&person.active!==false&&isCurrentTeamMember(person));
  const active=tasks.filter(task=>!["Completed","Cancelled"].includes(task.status));
  const review=tasks.filter(task=>task.status==="Submitted for Review").length;
  const blockedOrOverdue=tasks.filter(task=>task.status==="Blocked"||(!["Completed","Cancelled"].includes(task.status)&&task.due<currentDate())).length;
  const attention=[...tasks.filter(task=>["Blocked","Submitted for Review"].includes(task.status)),...active.filter(task=>task.due<currentDate()&&!["Blocked","Submitted for Review"].includes(task.status))].filter((task,index,list)=>list.findIndex(item=>item.id===task.id)===index).slice(0,6);
  const shown=attention.length?attention:active.slice(0,6);
  const lead=team.find(person=>person.name===department[1])||team.find(person=>isManager(person)&&person.department===department[0]);
  const score=curve[curve.length-1]?.score??0;
  const state=!tasks.length?"No activity":score>=68?"On track":score>=44?"Needs attention":"At risk";
  return <div className="manager-department-detail">
    <BackButton className="manager-detail-back" onClick={onBack} label="Back to Manager Home"/>
    <header className="manager-detail-header"><div><span className="panel-kicker">Function health</span><h1>{department[0]}</h1><p>Led by {lead?.name||department[1]}</p></div><span className={`manager-detail-state ${state.toLowerCase().replace(/\s+/g,"-")}`}>{state}</span></header>
    <section className="manager-detail-chart" aria-labelledby="manager-health-detail-title"><div className="manager-detail-chart-head"><div><span className="panel-kicker">Last 7 days · delivery and activity</span><h2 id="manager-health-detail-title">Delivery health trend</h2><p>Assignments give a small lift; work progress and delivery lift it more. Red shows setbacks or inactivity.</p></div><strong>{score}<small>/ 100</small></strong></div><DepartmentTrendChart curve={curve} label={`${department[0]} delivery health`} noTasks={!tasks.length}/></section>
    <div className="manager-detail-metrics"><div><span>Function people</span><strong>{departmentMembers.length}</strong></div><div><span>Active work</span><strong>{active.length}</strong></div><div><span>Awaiting review</span><strong>{review}</strong></div><div><span>Blocked / overdue</span><strong className={blockedOrOverdue?"metric-alert":""}>{blockedOrOverdue}</strong></div></div>
    <div className="manager-detail-columns"><section className="panel"><div className="panel-head"><span><span className="panel-kicker">Current team</span><span className="panel-title">Function people</span></span><span className="mono">{departmentMembers.length}</span></div><div className="list">{departmentMembers.map(person=><div className="row" key={person.id}><div className="inline"><Avatar person={person}/><div><div className="row-title">{person.name}</div><div className="row-meta">{person.position||employmentOf(person)} · {accessOf(person)}</div></div></div></div>)}{!departmentMembers.length&&<div className="empty">No active people are assigned to this function.</div>}</div></section><section className="panel"><div className="panel-head"><span><span className="panel-kicker">{attention.length?"Needs attention":"This week"}</span><span className="panel-title">Function tasks</span></span><span className="mono">{shown.length}</span></div><div className="list">{shown.map(task=><button className="row manager-detail-task" key={task.id} onClick={()=>onOpen(task.id)}><div className="row-main"><div className="row-title">{task.title}</div><div className="row-meta">{task.project} · Due {task.due}</div></div><Status s={task.status}/><ChevronRight size={14}/></button>)}{!shown.length&&<div className="empty">No function tasks are recorded for this week.</div>}</div></section></div>
  </div>;
}

function TaskList({tasks,onOpen,team,projects}:any){const [q,setQ]=useState("");const [status,setStatus]=useState("All");const [department,setDepartment]=useState("All");const [priority,setPriority]=useState("All");const [assignee,setAssignee]=useState("All");const people=(team||[]).filter((person:User)=>tasks.some((task:Task)=>taskAssignees(task).includes(person.id)));const departmentsList:string[]=[...new Set<string>(tasks.flatMap((task:Task)=>taskDepartments(task)))];const filtered=tasks.filter((t:Task)=>(status==="All"||t.status===status)&&(department==="All"||taskDepartments(t).includes(department))&&(priority==="All"||t.priority===priority)&&(assignee==="All"||taskAssignees(t).includes(assignee))&&`${t.title} ${t.project} ${t.code||t.id} ${taskDepartmentLabel(t)}`.toLowerCase().includes(q.toLowerCase()));return <><div className="filters"><div className="input search inline"><Search size={14}/><input style={{border:0,outline:0,width:"100%"}} placeholder="Search tasks" value={q} onChange={e=>setQ(e.target.value)}/></div><select className="select" value={department} onChange={e=>setDepartment(e.target.value)}><option value="All">All functions</option>{departmentsList.map(name=><option key={name}>{name}</option>)}</select><select className="select" value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="All">All assignees</option>{people.map((person:User)=><option key={person.id} value={person.id}>{person.name}</option>)}</select><select className="select" value={priority} onChange={e=>setPriority(e.target.value)}><option value="All">All priorities</option>{["Critical","Urgent","High","Normal","Medium","Low"].map(value=><option key={value}>{value}</option>)}</select><select className="select" value={status} onChange={e=>setStatus(e.target.value)}><option value="All">All statuses</option>{["Not Started","In Progress","Blocked","Submitted for Review","Changes Requested","Completed","Cancelled"].map(s=><option key={s}>{s}</option>)}</select></div><div className="panel table-wrap"><table className="table"><thead><tr><th>Task</th><th>Project</th><th>Functions</th><th>Owner</th><th>Due</th><th>Status</th><th></th></tr></thead><tbody>{filtered.map((t:Task)=><tr className={`task-table-row${overdueClass(t)}`} key={t.id} tabIndex={0} role="button" aria-label={`Open ${t.title}`} onClick={()=>onOpen(t.id)} onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();onOpen(t.id)}}}><td><div className="task-title-cell">{(()=>{const project=projectOfTask(t,projects);return project?<span className="objective-project-icon small" title={project.name}><ProjectLogo project={project} size={30}/></span>:null})()}<div><b>{t.title}</b><br/><span className="muted">{t.code||t.id} · {t.priority} priority</span></div></div></td><td>{t.project}</td><td>{taskDepartmentLabel(t)}{t.taskLeadId&&<><br/><span className="muted">Lead: {team?.find((person:User)=>person.id===t.taskLeadId)?.name||"Assigned"}</span></>}</td><td>{taskAssignees(t).map(id=>team?.find((u:User)=>u.id===id)?.name).filter(Boolean).join(", ")||"Unassigned"}</td><td>{t.due}</td><td><OverdueBadge task={t}/> <Status s={t.status}/></td><td><button className="btn" onClick={event=>{event.stopPropagation();onOpen(t.id)}}>View details</button></td></tr>)}</tbody></table>{!filtered.length&&<div className="empty"><strong>No matching tasks</strong>Try a different search.</div>}</div></>}

function ProjectDetail({user,project,tasks,objectives,team,functions,onBack,onOpen,onProjectUpdated,onProjectDeleted,flash}:{user:User;project:Project;tasks:Task[];objectives:WeeklyObjective[];team:User[];functions:FunctionInfo[];onBack:()=>void;onOpen:(id:string)=>void;onProjectUpdated:(project:Project)=>void;onProjectDeleted:(id:string)=>void;onResourceAdded?:(resource:ProjectResource)=>void;flash:(message:string)=>void}){
  const [sheet,setSheet]=useState<null|"teams"|"people"|"edit">(null);
  const [draft,setDraft]=useState({name:project.name,description:project.description,githubUrl:project.githubUrl,logoUrl:project.logoUrl||""});
  const [logoFile,setLogoFile]=useState<File|null>(null);
  const [saving,setSaving]=useState(false);
  const teamIds=project.teamIds||[];
  const [pickedTeams,setPickedTeams]=useState<string[]>(teamIds);
  const [pickedPeople,setPickedPeople]=useState<string[]>([]);
  const projectTeams=functions.filter(fn=>teamIds.includes(fn.id));
  const unitsOf=(fn:FunctionInfo)=>[fn,...fn.specialisations];
  // The parts of the assigned teams this person leads (a whole function, or one team inside it): they choose its people.
  const ledUnits=projectTeams.flatMap(unitsOf).filter(unit=>unit.leader?.ref===user.id);
  const ledTeams=ledUnits;
  const teamPeopleRefs=new Set(ledUnits.flatMap(unit=>unit.memberRefs));
  teamPeopleRefs.delete(user.id);
  const teamPeople=team.filter(person=>teamPeopleRefs.has(person.id)&&person.active!==false).sort((a,b)=>a.name.localeCompare(b.name));
  const isCeo=accessOf(user)==="Superadmin";
  const canAssignPeople=!isCeo&&ledUnits.length>0;
  const personName=(id?:string)=>team.find(person=>person.id===id)?.name||"Unassigned";
  const projectName=project.name.toLowerCase();
  const projectDepartments=[...new Set(projectTeams.flatMap(fn=>unitsOf(fn).map(unit=>unit.name)))];
  const linkedObjectives=objectives.filter(objective=>{
    if(objective.projectIds?.includes(project.id))return true;
    return !objective.projectIds?.length&&`${objective.title} ${objective.description}`.toLowerCase().includes(projectName);
  }).sort((a,b)=>Number(a.status==="Complete")-Number(b.status==="Complete")||objectivePriorityRank[a.priority]-objectivePriorityRank[b.priority]||a.dueDate.localeCompare(b.dueDate));
  const projectTasks=tasks.filter(task=>task.project===project.name);
  const blockedTasks=projectTasks.filter(task=>task.status==="Blocked");
  const blockedObjectives=linkedObjectives.filter(objective=>objective.status==="Blocked");
  const blockerCount=blockedTasks.length+blockedObjectives.length;
  const teamLeaderIds=projectTeams.flatMap(unitsOf).map(unit=>unit.leader?.ref).filter((id):id is string=>Boolean(id));
  const contributors=[...new Set([...teamLeaderIds,...project.assigneeIds,...projectTasks.flatMap(task=>taskAssignees(task))])].map(id=>team.find(person=>person.id===id)).filter((person):person is User=>Boolean(person)&&person!.active!==false).map(person=>{
    const mine=projectTasks.filter(task=>taskAssignees(task).includes(person.id)&&task.status!=="Cancelled");
    const done=mine.filter(task=>task.status==="Completed").length;
    return {person,total:mine.length,done,blocked:mine.filter(task=>task.status==="Blocked").length};
  }).sort((a,b)=>b.done-a.done||b.total-a.total||a.person.name.localeCompare(b.person.name));
  const openEdit=()=>{setDraft({name:project.name,description:project.description==="Project workspace"?"":project.description,githubUrl:project.githubUrl,logoUrl:project.logoUrl||""});setSheet("edit")};
  const removeProject=async()=>{if(!window.confirm(`Delete "${project.name}"? The project page goes away. Its tasks are kept. This cannot be undone.`))return;setSaving(true);try{const response=await fetch(`/api/projects/${encodeURIComponent(project.id)}`,{method:"DELETE"});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||"Could not delete this project.");flash(`Deleted ${project.name}`);onProjectDeleted(project.id)}catch(error){flash(error instanceof Error?error.message:"Could not delete this project.");setSaving(false)}};
  const openTeams=()=>{setPickedTeams(teamIds);setSheet("teams")};
  const openPeople=()=>{setPickedPeople(project.assigneeIds.filter(id=>teamPeopleRefs.has(id)));setSheet("people")};
  const save=async(body:Record<string,unknown>)=>{setSaving(true);try{const response=await fetch(`/api/projects/${encodeURIComponent(project.id)}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const payload=await response.json();if(!response.ok)throw new Error(payload.error||"Could not update this project.");onProjectUpdated(payload.project);setSheet(null);flash("Project updated")}catch(error){flash(error instanceof Error?error.message:"Project update failed")}finally{setSaving(false)}};
  const toggle=(list:string[],id:string)=>list.includes(id)?list.filter(item=>item!==id):[...list,id];
  return <div className="project-page">
    <BackButton onClick={onBack} label="Projects"/>
    <header className="project-page-hero">
      <ProjectLogo project={project} size={64}/>
      <div className="project-page-title">
        <h1>{project.name}</h1>
        {project.description&&<p>{project.description}</p>}
        <div className="project-page-teams">{projectTeams.length?projectTeams.map(fn=><span key={fn.id}>{fn.name}</span>):<em>{isCeo?"No teams assigned yet":"Waiting for the CEO to assign a team"}</em>}</div>
      </div>
      <div className="project-page-actions">
        {isCeo&&<button type="button" className="project-page-secondary" onClick={openEdit}><Settings size={15}/> Edit project</button>}
        {isCeo&&<button type="button" className="project-page-primary" onClick={openTeams}><Users size={15}/> {teamIds.length?"Change teams":"Assign teams"}</button>}
        {canAssignPeople&&<button type="button" className="project-page-primary" onClick={openPeople}><Users size={15}/> Assign people</button>}
        {project.githubUrl&&<a className="project-page-icon" href={project.githubUrl} target="_blank" rel="noreferrer" aria-label="Open GitHub repository" title="Open GitHub repository"><Github size={17}/></a>}
      </div>
    </header>

    <section className="project-page-card" aria-labelledby="pp-objectives">
      <div className="project-page-card-head"><h2 id="pp-objectives">Objectives</h2><span>{linkedObjectives.length}</span></div>
      {linkedObjectives.length?<ul className="project-page-list">{linkedObjectives.map(objective=><li key={objective.id}><div><b>{objective.title}</b><small>{personName(objective.teamLeadId||objective.managerId)} · Due {shortDay(objective.dueDate)}</small></div><Status s={objective.status}/></li>)}</ul>:<p className="project-page-empty">No objectives are linked to this project yet.</p>}
    </section>

    <section className="project-page-card" aria-labelledby="pp-blockers">
      <div className="project-page-card-head"><h2 id="pp-blockers">Blockers</h2><span className={blockerCount?"alert":""}>{blockerCount}</span></div>
      {blockerCount?<ul className="project-page-list">
        {blockedObjectives.map(objective=><li key={objective.id}><div><b>{objective.title}</b><small>{objective.blockerMessage||"Blocked"} · Objective · {personName(objective.teamLeadId||objective.managerId)}</small></div></li>)}
        {blockedTasks.map(task=><li key={task.id}><button type="button" onClick={()=>onOpen(task.id)}><div><b>{task.title}</b><small>{task.blocker?.reason||task.blockerReason||"Blocked"} · Task · {taskAssignees(task).map(personName).join(", ")||"Unassigned"}</small></div><ChevronRight size={15} aria-hidden="true"/></button></li>)}
      </ul>:<p className="project-page-empty clear"><Check size={15}/> Nothing is blocking this project.</p>}
    </section>

    <section className="project-page-card" aria-labelledby="pp-people">
      <div className="project-page-card-head"><h2 id="pp-people">People contributions</h2><span>{contributors.length}</span></div>
      {contributors.length?<ul className="project-page-list people">{contributors.map(({person,total,done,blocked})=><li key={person.id}>
        <Avatar person={person} size={40}/>
        <div className="project-page-person"><b>{person.name}</b><small>{person.position||employmentOf(person)} · {person.department||"No team"}</small>
          <div className="project-page-bar" role="progressbar" aria-label={`${person.name}: ${done} of ${total} tasks done`} aria-valuenow={total?Math.round(done/total*100):0} aria-valuemin={0} aria-valuemax={100}><span style={{width:`${total?done/total*100:0}%`}}/></div></div>
        <div className="project-page-count"><strong>{done}</strong><small>of {total} {total===1?"task":"tasks"}{blocked?` · ${blocked} blocked`:""}</small></div>
      </li>)}</ul>:<p className="project-page-empty">{teamIds.length?"The team leader hasn’t assigned anyone yet.":"People appear once a team is assigned."}</p>}
    </section>

    {logoFile&&<PhotoEditor file={logoFile} name={project.name} onCancel={()=>setLogoFile(null)} onApply={result=>{setDraft(value=>({...value,logoUrl:result}));setLogoFile(null)}}/>}
    {sheet==="edit"&&<Modal className="project-sheet" title="Edit project" onClose={()=>setSheet(null)} footer={<><button className="btn danger project-sheet-delete" disabled={saving} onClick={removeProject}>Delete project</button><button className="btn" onClick={()=>setSheet(null)}>Cancel</button><button className="btn primary" disabled={saving||!draft.name.trim()||(Boolean(draft.githubUrl)&&!/^https?:\/\/(www\.)?github\.com\/.+/i.test(draft.githubUrl))} onClick={()=>save({name:draft.name,description:draft.description,githubUrl:draft.githubUrl,logoUrl:draft.logoUrl})}>{saving?"Saving…":"Save"}</button></>}>
      <div className="project-edit-logo"><ProjectLogo project={{...project,logoUrl:draft.logoUrl||undefined}} size={72}/><div><label className="btn">Change logo<input type="file" hidden accept="image/*" onChange={event=>{const file=event.target.files?.[0];event.currentTarget.value="";if(!file)return;const problem=checkPhotoFile(file);if(problem)flash(problem);else setLogoFile(file)}}/></label>{draft.logoUrl&&<button type="button" className="btn" onClick={()=>setDraft(value=>({...value,logoUrl:""}))}>Remove</button>}</div></div>
      <label className="form-label">Project name<input className="input" value={draft.name} onChange={event=>setDraft(value=>({...value,name:event.target.value}))} maxLength={160}/></label>
      <label className="form-label">Description<textarea className="input" rows={3} value={draft.description} onChange={event=>setDraft(value=>({...value,description:event.target.value}))} maxLength={1000}/></label>
      <label className="form-label">GitHub repository<input className="input" value={draft.githubUrl} onChange={event=>setDraft(value=>({...value,githubUrl:event.target.value}))} placeholder="https://github.com/olyxee/repository"/></label>
    </Modal>}
    {sheet==="teams"&&<Modal className="project-sheet" title="Assign teams" onClose={()=>setSheet(null)} footer={<><button className="btn" onClick={()=>setSheet(null)}>Cancel</button><button className="btn primary" disabled={saving} onClick={()=>save({teamIds:pickedTeams})}>{saving?"Saving…":"Save"}</button></>}>
      <p className="project-sheet-note">Teams own the work. Each team’s leader chooses who from their team joins.</p>
      <ul className="project-sheet-list">{functions.map(fn=><li key={fn.id}><label><input type="checkbox" checked={pickedTeams.includes(fn.id)} onChange={()=>setPickedTeams(list=>toggle(list,fn.id))}/><span><b>{fn.name}</b><small>{fn.leader?`Led by ${fn.leader.name}`:"No leader yet"}</small></span></label></li>)}</ul>
    </Modal>}
    {sheet==="people"&&<Modal className="project-sheet" title="Assign people" onClose={()=>setSheet(null)} footer={<><button className="btn" onClick={()=>setSheet(null)}>Cancel</button><button className="btn primary" disabled={saving} onClick={()=>save({assigneeIds:[...project.assigneeIds.filter(id=>!teamPeopleRefs.has(id)),...pickedPeople]})}>{saving?"Saving…":"Save"}</button></>}>
      <p className="project-sheet-note">Choose who from {ledTeams.map(fn=>fn.name).join(", ")} works on {project.name}.</p>
      <ul className="project-sheet-list">{teamPeople.map(person=><li key={person.id}><label><input type="checkbox" checked={pickedPeople.includes(person.id)} onChange={()=>setPickedPeople(list=>toggle(list,person.id))}/><Avatar person={person} size={32}/><span><b>{person.name}</b><small>{person.position||employmentOf(person)}</small></span></label></li>)}</ul>
    </Modal>}
  </div>;
}
  function TaskDetail({task,user,team,projectsData,can,update,refresh,flash,deleteTask,onBack}:{task:Task;user:User;team:User[];projectsData:Project[];can:(x:string)=>boolean;update:(id:string,p:Partial<Task>)=>Promise<void>;refresh:()=>Promise<void>;flash:(message:string)=>void;deleteTask:(task:Task)=>Promise<void>;onBack:()=>void}){
       const mine=taskAssignees(task).includes(user.id)&&employmentOf(user)==="Intern"; const reviewer=can("review")&&!mine; const [message,setMessage]=useState(""); const [linkUrl,setLinkUrl]=useState(""); const [checkText,setCheckText]=useState(""); const [showCheckForm,setShowCheckForm]=useState(false); const [showCommentForm,setShowCommentForm]=useState(false); const [evidenceUrl,setEvidenceUrl]=useState(""); const [evidenceLabel,setEvidenceLabel]=useState("Evidence"); const [evidenceFile,setEvidenceFile]=useState<File|null>(null); const [uploadingEvidence,setUploadingEvidence]=useState(false); const [summary,setSummary]=useState(""); const [reviewFeedback,setReviewFeedback]=useState(""); const [showFeedback,setShowFeedback]=useState(false); const [blocker,setBlocker]=useState(""); const [showBlocker,setShowBlocker]=useState(false); const [saving,setSaving]=useState(false); const [editAssignee,setEditAssignee]=useState(task.assignee||""); const [editPriority,setEditPriority]=useState(task.priority); const [editDue,setEditDue]=useState(task.due);
    const owner=team.find(person=>person.id===task.taskLeadId)?.name||team.find(person=>person.id===task.assignee)?.name||"Unassigned";
    const project=projectsData.find(item=>item.name===task.project);
    const collaborators=taskAssignees(task).filter(id=>id!==task.taskLeadId).map(id=>team.find(person=>person.id===id)).filter(Boolean) as User[];
      const validEvidenceUrl=!evidenceUrl.trim()||/^https?:\/\/\S+$/i.test(evidenceUrl.trim())||/^\/api\/assets\/[0-9a-f-]+$/i.test(evidenceUrl.trim());
      const nextStepCopy=task.status==="Not Started"?"Start the task when you are ready. This unlocks progress tracking and work submission.":task.status==="Blocked"?"Resume the task when the blocker has been cleared.":task.status==="Submitted for Review"?"Your work is with your Manager for review. You can still add a comment if needed.":task.status==="Completed"?"This task is complete. Your work and feedback remain available here.":task.status==="Cancelled"?"This task has been cancelled. No further action is required.":"Work through the checklist, share progress, and submit your work when it is ready.";
       if(employmentOf(user)==="Intern"&&mine)return <InternTaskDetail task={task} user={user} team={team} repositoryUrl={task.githubUrl||projectsData.find(project=>project.name===task.project)?.githubUrl||""} onBack={onBack} update={update} refresh={refresh} flash={flash}/>;
        if(isManager(user)&&reviewer)return <ManagerTaskDetail task={task} user={user} team={team} onBack={onBack} update={update} refresh={refresh} flash={flash} deleteTask={deleteTask}/>;
   const mutate=async(path:string,method:string,body:unknown,success:string)=>{setSaving(true);try{const response=await fetch(path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw new Error(result.error||"Task update failed.");await refresh();flash(success);}catch(error){flash(error instanceof Error?error.message:"Task update failed.");}finally{setSaving(false)}};
     const submitWork=async()=>{if(!summary.trim()||!validEvidenceUrl)return;setSaving(true);try{if(evidenceUrl.trim()){const evidenceResponse=await fetch(`/api/tasks/${task.id}/evidence`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({label:evidenceLabel.trim()||"Evidence",url:evidenceUrl.trim()})});const evidenceResult=await evidenceResponse.json();if(!evidenceResponse.ok)throw new Error(evidenceResult.error||"Could not attach evidence.");}const submitResponse=await fetch(`/api/tasks/${task.id}/submit`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({summary:summary.trim()})});const submitResult=await submitResponse.json();if(!submitResponse.ok)throw new Error(submitResult.error||"Could not send this task for review.");await refresh();setEvidenceUrl("");setSummary("");flash("Work sent for review.");}catch(error){flash(error instanceof Error?error.message:"Could not submit the work.");}finally{setSaving(false)}};
     const chooseEvidence=async(files?:File[])=>{if(!files?.length)return;setUploadingEvidence(true);try{const {archive:file,url}=await uploadZipped(files);setEvidenceFile(file);setEvidenceLabel(file.name);setEvidenceUrl(url);flash("Evidence file ready.");}catch(error){flash(error instanceof Error?error.message:"Could not upload evidence.");}finally{setUploadingEvidence(false)}};
      return <div className={`task-detail ${employmentOf(user)==="Intern"?"task-detail-intern":"task-detail-manager"}`}>
      {isAdmin(user)&&<button className="btn danger" disabled={saving} onClick={()=>deleteTask(task)}>Delete task</button>}
     <BackButton onClick={onBack} label="Back to tasks"/>
       <div className="task-workspace-head"><div><div className="eyebrow">{task.code||task.id} / {task.project} / {taskDepartmentLabel(task)}</div><h1 className="title">{task.title}</h1><div className="inline"><Status s={task.status}/><span className="muted">{task.priority} priority · Due {task.due}</span></div></div><div className="task-head-actions">{task.githubUrl&&<a className="btn task-github-link" href={task.githubUrl} target="_blank" rel="noreferrer"><Github size={15}/> Open GitHub</a>}<div className="task-ownership"><span>Assigned to <b>{owner}</b></span><span>Assigned by <b>{task.creatorName||"Olyxee"}</b></span></div></div></div>
       <section className="task-detail-summary" aria-label="Task summary"><span><small>Functions</small><b>{taskDepartmentLabel(task)}</b></span><span><small>Lead</small><b>{owner}</b></span><span><small>Due date</small><b>{task.due}</b></span><span><small>Priority</small><b>{task.priority}</b></span>{task.deliverables&&<span className="task-deliverables-summary"><small>Deliverables</small><b>{task.deliverables}</b></span>}</section>
        <section className="task-collaboration" aria-label="Task collaboration"><div><span className="task-collaboration-icon"><Users size={18}/></span><span><small>Task team</small><b>{taskAssignees(task).length?`${taskAssignees(task).length} ${taskAssignees(task).length===1?"owner":"owners"}`:"Unassigned"}</b></span></div>{taskAssignees(task).length?<div className="task-collaborator-list">{taskAssignees(task).map(id=>{const person=team.find(item=>item.id===id);return person?<span key={person.id} title={person.name}><Avatar person={person} size={34}/><span><b>{person.name}{id===task.taskLeadId?" · Lead":""}</b><small>{person.position||person.department}</small></span></span>:null})}</div>:<p>No assignees are assigned to this task.</p>}</section>
     {task.blockerReason&&<div className="notice task-blocker"><AlertTriangle size={14}/> <b>Blocked:</b> {task.blockerReason}</div>}
      {mine&&["In Progress","Changes Requested"].includes(task.status)&&<div className="task-file-evidence"><label className="btn">{uploadingEvidence?"Uploading…":"Choose evidence file"}<input type="file" multiple hidden disabled={uploadingEvidence||saving} onChange={event=>{void chooseEvidence(Array.from(event.target.files||[]));event.currentTarget.value=""}}/></label>{evidenceFile&&<span>{evidenceFile.name}</span>}<small>Optional. You can also paste a URL below.</small></div>}
      <div className="task-workspace-grid">
        <section className="panel detail-section task-main"><div className="task-description-card"><div className="task-section-heading"><span><FileText size={18}/></span><div><h3>Task brief</h3><p>What you need to deliver.</p></div></div><p>{task.description||"No description provided."}</p></div>
         <div className="task-section"><h3>Progress checklist</h3><div className="task-checklist">{(task.checklist||[]).map(item=><label key={item.id}><input type="checkbox" checked={item.completed} disabled={!mine||saving} onChange={event=>mutate(`/api/tasks/${task.id}/checklist/${item.id}`,"PATCH",{completed:event.target.checked},"Checklist updated.")}/><span>{item.text}</span></label>)}{!(task.checklist||[]).length&&<p className="row-meta">No checklist items yet.</p>}</div>{(mine||reviewer)&&<div className="inline"><input className="input" value={checkText} onChange={e=>setCheckText(e.target.value)} placeholder="Add checklist item"/><button className="btn" disabled={!checkText.trim()||saving} onClick={async()=>{await mutate(`/api/tasks/${task.id}/checklist`,"POST",{text:checkText},"Checklist item added.");setCheckText("")}}>Add</button></div>}</div>
           <div className="task-section task-delivery-section"><div className="task-section-heading"><span><FileCheck2 size={18}/></span><div><h3>Submit your work</h3><p>Add a required summary and optional evidence link.</p></div></div><div className="task-evidence">{(task.evidence||[]).map(item=><a href={item.url} target="_blank" rel="noreferrer" key={item.id}><FileText size={14}/><span>{item.label}</span></a>)}</div>{mine&&["In Progress","Changes Requested"].includes(task.status)&&<div className="task-pr-submit"><label>Evidence label<input className="input" value={evidenceLabel} onChange={e=>setEvidenceLabel(e.target.value)} placeholder="Demo, design file, repository"/></label><label>Evidence link <span className="muted">(optional)</span><input className="input" type="url" value={evidenceUrl} onChange={e=>setEvidenceUrl(e.target.value)} placeholder="https://…"/></label>{evidenceUrl&&!validEvidenceUrl&&<small className="person-field-error">Enter a valid http(s) link.</small>}<label>Submission summary<textarea className="textarea" rows={3} value={summary} onChange={e=>setSummary(e.target.value)} placeholder="What did you complete, and what should your Manager review?"/></label><button className="btn primary" disabled={!summary.trim()||!validEvidenceUrl||saving} onClick={submitWork}><FileCheck2 size={15}/>{saving?"Sending…":"Submit for review"}</button></div>}{mine&&task.status==="Not Started"&&<div className="task-pr-guidance">Start the task first. When your work is ready, the submission form will appear here.</div>}{task.status==="Submitted for Review"&&<div className="task-pr-guidance submitted"><Check size={15}/> Your work has been sent for review.</div>}</div>
           <details className="task-section task-secondary-section" open={accessOf(user)!=="Member"}><summary>Discussion <span>{(task.updates||[]).length}</span></summary><div className="task-secondary-content"><div className="task-section-heading"><span><CircleHelp size={18}/></span><div><h3>Discussion</h3><p>Questions and comments stay attached to this task.</p></div></div><div className="task-feed">{(task.updates||[]).map(item=><article className={item.authorRole==="Manager"?"manager-comment":""} key={item.id}><div><b>{item.authorName}</b><span>{item.authorRole} · {new Date(item.createdAt).toLocaleString()}</span></div><small>{item.type}</small><p>{item.message}</p>{item.linkUrl&&<a href={item.linkUrl} target="_blank" rel="noreferrer">{item.linkUrl}</a>}</article>)}{!(task.updates||[]).length&&<div className="task-feed-empty">No discussion yet.</div>}</div><div className="task-update-form"><textarea className="textarea" rows={3} value={message} onChange={e=>setMessage(e.target.value)} placeholder={mine?"Ask your Manager a question or leave a comment…":"Leave a clear comment for the assignee…"}/><input className="input" type="url" value={linkUrl} onChange={e=>setLinkUrl(e.target.value)} placeholder="Optional supporting link"/><button className="btn" disabled={!message.trim()||saving} onClick={async()=>{await mutate(`/api/tasks/${task.id}/updates`,"POST",{type:"General comment",message,linkUrl},"Comment posted.");setMessage("");setLinkUrl("")}}>Post comment</button></div></div></details>
       </section>
        <aside className="task-side"><section className="panel detail-section"><h3>{mine?"Next step":"Actions"}</h3>{mine&&<p className="task-next-step-copy">{nextStepCopy}</p>}<div className="form-grid">{mine&&task.status==="Not Started"&&<button className="btn primary" disabled={saving} onClick={()=>update(task.id,{status:"In Progress"})}>Start working</button>}{mine&&!["Blocked","Completed","Cancelled","Submitted for Review"].includes(task.status)&&!showBlocker&&<button className="btn" onClick={()=>setShowBlocker(true)}>I need help</button>}{mine&&!["Blocked","Completed","Cancelled","Submitted for Review"].includes(task.status)&&showBlocker&&<><textarea className="textarea" rows={3} autoFocus value={blocker} onChange={e=>setBlocker(e.target.value)} placeholder="What is stopping you?"/><div className="inline"><button className="btn" onClick={()=>{setShowBlocker(false);setBlocker("")}}>Cancel</button><button className="btn danger" disabled={!blocker.trim()||saving} onClick={()=>update(task.id,{status:"Blocked",blockerReason:blocker})}>Tell my Manager</button></div></>}{mine&&task.status==="Blocked"&&<button className="btn primary" disabled={saving} onClick={()=>update(task.id,{status:"In Progress"})}>Resume working</button>}{task.status==="Submitted for Review"&&reviewer&&<><button className="btn primary" disabled={saving} onClick={()=>update(task.id,{status:"Completed"})}>Approve and complete</button><button className="btn" disabled={saving} onClick={()=>update(task.id,{status:"Changes Requested"})}>Request changes</button></>}</div></section>{isAdmin(user)&&<section className="panel detail-section"><h3>Task administration</h3><div className="form-grid"><label className="form-label">Assignee<select className="select" value={editAssignee} onChange={e=>setEditAssignee(e.target.value)}><option value="">Unassigned</option>{team.filter(isCurrentTeamMember).map(person=><option key={person.id} value={person.id}>{person.name}</option>)}</select></label><label className="form-label">Priority<select className="select" value={editPriority} onChange={e=>setEditPriority(e.target.value as Task["priority"])}>{["Critical","High","Medium","Low"].map(value=><option key={value}>{value}</option>)}</select></label><label className="form-label">Due date<input className="input" type="date" value={editDue} onChange={e=>setEditDue(e.target.value)}/></label><button className="btn" disabled={!editDue||saving} onClick={()=>mutate(`/api/tasks/${task.id}`,"PATCH",{assignee:editAssignee,priority:editPriority,due:editDue},"Task details updated.")}>Save task details</button></div></section>}<details className="panel detail-section task-activity-panel" open={accessOf(user)!=="Member"}><summary>Activity <span>{(task.activityLog||[]).length}</span></summary><div className="task-activity">{(task.activityLog||[]).map(item=><div key={item.id}><b>{item.action}</b><span>{item.actorName} · {new Date(item.createdAt).toLocaleString()}</span></div>)}</div></details></aside>
     </div>
   </div>
  }
 function ManagerTaskDetail({task,user,team,onBack,update,refresh,flash,deleteTask}:{task:Task;user:User;team:User[];onBack:()=>void;update:(id:string,p:Partial<Task>)=>Promise<void>;refresh:()=>Promise<void>;flash:(message:string)=>void;deleteTask:(task:Task)=>Promise<void>}){
  const [saving,setSaving]=useState(false);
  const [showCheckForm,setShowCheckForm]=useState(false);
  const [showCommentForm,setShowCommentForm]=useState(false);
  const [checkText,setCheckText]=useState("");
  const [message,setMessage]=useState("");
   const [reviewFeedback,setReviewFeedback]=useState("");
  const assignee=team.find(person=>person.id===task.taskLeadId)||team.find(person=>taskAssignees(task).includes(person.id));
  const owner=assignee?.name||"Unassigned";
  const submissions=(task.updates||[]).filter(item=>["Submission","Resubmission"].includes(item.type));
  const latestSubmission=submissions[submissions.length-1];
  const discussion=(task.updates||[]).filter(item=>!["Submission","Resubmission","Progress update"].includes(item.type));
  const completedChecks=(task.checklist||[]).filter(item=>item.completed).length;
  const mutate=async(path:string,body:unknown,success:string)=>{
    setSaving(true);
    try{
      const response=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||"Task update failed.");
      await refresh(); flash(success); return true;
    }catch(error){flash(error instanceof Error?error.message:"Task update failed.");return false}
    finally{setSaving(false)}
  };
  const addChecklist=async()=>{
    if(!checkText.trim())return;
    if(await mutate(`/api/tasks/${task.id}/checklist`,{text:checkText.trim()},"Checklist item added.")){setCheckText("");setShowCheckForm(false)}
  };
  const postComment=async()=>{
    if(!message.trim())return;
    if(await mutate(`/api/tasks/${task.id}/updates`,{type:"General comment",message:message.trim()},"Comment posted.")){setMessage("");setShowCommentForm(false)}
  };
  return <div className="task-detail task-detail-manager">
    <BackButton onClick={onBack} label="Back to tasks"/>
    <header className="manager-task-head"><div><div className="eyebrow">{task.code||task.id} · {task.project}</div><h1 className="title">{task.title}</h1><div className="task-work-meta"><Status s={task.status}/><span>{owner}</span><span>Due {task.due}</span><span>{task.priority} priority</span></div></div>{task.githubUrl&&<a className="btn task-github-link" href={task.githubUrl} target="_blank" rel="noreferrer"><Github size={15}/> Open GitHub</a>}</header>
     {task.deliverables&&<section className="manager-task-section task-deliverables-summary"><div className="manager-section-title"><div><h2>Deliverables</h2><p>Expected outcome for this task.</p></div></div><p className="manager-task-brief">{task.deliverables}</p></section>}{task.blockerReason&&<div className="notice task-blocker"><AlertTriangle size={14}/><b>Needs attention:</b> {task.blockerReason}</div>}
     {task.status==="Submitted for Review"&&<section className="manager-review-callout"><div><small>Review required</small><h2>Review {owner}’s work</h2><p>{latestSubmission?.message||"The work has been submitted and is ready for your review."}</p></div><div className="manager-review-form"><label>Written feedback<textarea className="textarea" rows={3} value={reviewFeedback} onChange={event=>setReviewFeedback(event.target.value)} placeholder={`Tell ${owner} what was done well or what needs to change…`}/></label><div className="manager-decision-actions"><button className="btn" disabled={saving||!reviewFeedback.trim()} onClick={()=>update(task.id,{status:"Changes Requested",feedback:reviewFeedback.trim()} as Partial<Task>)}>Request changes</button><button className="btn primary" disabled={saving||!reviewFeedback.trim()} onClick={()=>update(task.id,{status:"Completed",feedback:reviewFeedback.trim()} as Partial<Task>)}><Check size={15}/> Save review & approve</button></div></div></section>}
    <div className="manager-task-grid">
      <main className="manager-task-main">
        <section className="manager-task-section"><div className="manager-section-title"><div><h2>Task brief</h2><p>What was assigned.</p></div></div><p className="manager-task-brief">{task.description||"No description was provided."}</p></section>
        <section className="manager-task-section"><div className="manager-section-title"><div><h2>Submission</h2><p>{latestSubmission?`Submitted by ${latestSubmission.authorName}`:"No work has been submitted yet."}</p></div></div>{latestSubmission?<div className="manager-submission"><p>{latestSubmission.message}</p><small>{new Date(latestSubmission.createdAt).toLocaleString()}</small></div>:<div className="intern-empty">Waiting for the intern to submit their work.</div>}{task.evidence?.length?<div className="intern-evidence-list">{task.evidence.map(item=><a key={item.id} href={item.url} target="_blank" rel="noreferrer"><FileText size={14}/>{item.label}</a>)}</div>:null}</section>
        <details className="manager-task-section manager-collapsible"><summary>Checklist <span>{completedChecks}/{(task.checklist||[]).length}</span></summary><div className="manager-collapsible-body"><div className="task-checklist">{(task.checklist||[]).map(item=><label key={item.id}><input type="checkbox" checked={item.completed} disabled/><span>{item.text}</span></label>)}{!(task.checklist||[]).length&&<p className="row-meta">No checklist items.</p>}</div>{!showCheckForm?<button className="btn" onClick={()=>setShowCheckForm(true)}>Add checklist item</button>:<div className="manager-inline-form"><input className="input" value={checkText} onChange={event=>setCheckText(event.target.value)} placeholder="Checklist item" autoFocus/><div className="inline"><button className="btn" onClick={()=>{setShowCheckForm(false);setCheckText("")}}>Cancel</button><button className="btn primary" disabled={!checkText.trim()||saving} onClick={addChecklist}>Add</button></div></div>}</div></details>
        <details className="manager-task-section manager-collapsible"><summary>Discussion <span>{discussion.length}</span></summary><div className="manager-collapsible-body"><div className="intern-discussion">{discussion.map(item=><article key={item.id}><div><b>{item.authorName}</b><span>{item.authorRole} · {new Date(item.createdAt).toLocaleString()}</span></div><p>{item.message}</p></article>)}{!discussion.length&&<div className="intern-empty">No messages yet.</div>}</div>{!showCommentForm?<button className="btn" onClick={()=>setShowCommentForm(true)}>Add comment</button>:<div className="manager-inline-form"><textarea className="textarea" rows={3} value={message} onChange={event=>setMessage(event.target.value)} placeholder={`Write a short message to ${owner}…`} autoFocus/><div className="inline"><button className="btn" onClick={()=>{setShowCommentForm(false);setMessage("")}}>Cancel</button><button className="btn primary" disabled={!message.trim()||saving} onClick={postComment}>Post comment</button></div></div>}</div></details>
      </main>
       <aside className="manager-task-side">{assignee?<section className="manager-assignee-profile"><div className="manager-assignee-avatar"><Avatar person={assignee} size={58}/><span className={accountOf(assignee)==="Active"?"is-active":""}/></div><div className="manager-assignee-identity"><small>Assigned to</small><h3>{assignee.name}</h3><p>{assignee.position||employmentOf(assignee)}</p></div><div className="manager-assignee-details"><span><small>Function</small><b>{assignee.department||"Unassigned"}</b></span><span><small>Account</small><b>{accountOf(assignee)}</b></span></div>{assignee.email&&<a href={`mailto:${assignee.email}`}>{assignee.email}</a>}{assignee.githubUsername&&<a href={`https://github.com/${assignee.githubUsername}`} target="_blank" rel="noreferrer"><Github size={13}/>@{assignee.githubUsername}</a>}</section>:<section className="manager-assignee-profile manager-assignee-empty"><small>Assigned to</small><b>Unassigned</b><p>Assign someone before work begins.</p></section>}<section><small>Status</small><Status s={task.status}/></section><section><small>Due date</small><b>{task.due}</b></section><section><small>Priority</small><b>{task.priority}</b></section>{task.createdBy===user.id&&<section><button className="btn danger" disabled={saving} onClick={()=>deleteTask(task)}>Delete task</button></section>}<details><summary>Activity <span>{(task.activityLog||[]).length}</span></summary><div className="task-activity">{(task.activityLog||[]).map(item=><div key={item.id}><b>{item.action}</b><span>{item.actorName} · {new Date(item.createdAt).toLocaleString()}</span></div>)}</div></details></aside>
    </div>
  </div>
}

export function InternTaskDetail({task,user,team,repositoryUrl,onBack,update,refresh,flash}:{task:Task;user:User;team:User[];repositoryUrl?:string;onBack:()=>void;update:(id:string,p:Partial<Task>)=>Promise<void>;refresh:()=>Promise<void>;flash:(message:string)=>void}){
  const [summary,setSummary]=useState("");
  const [evidenceUrl,setEvidenceUrl]=useState("");
  const [evidenceLabel,setEvidenceLabel]=useState("Evidence");
  const [evidenceFile,setEvidenceFile]=useState<File|null>(null);
  const [uploading,setUploading]=useState(false);
  const [saving,setSaving]=useState(false);
  const [showSubmitForm,setShowSubmitForm]=useState(false);
  const [completingItemId,setCompletingItemId]=useState<string|null>(null);
  const [completionNote,setCompletionNote]=useState("");
  const [helpOpen,setHelpOpen]=useState(false);
  const [helpCategory,setHelpCategory]=useState("Requirements unclear");
  const [helpExplanation,setHelpExplanation]=useState("");
  const validEvidenceUrl=!evidenceUrl.trim()||/^https?:\/\/\S+$/i.test(evidenceUrl.trim())||/^\/api\/assets\/[0-9a-f-]+$/i.test(evidenceUrl.trim());
  const feedback=[...(task.updates||[])].filter(item=>item.type==="Review feedback"||item.type==="Changes Requested").pop();
  const hasPriorSubmission=(task.updates||[]).some(item=>["Submission","Resubmission"].includes(item.type));
  const helpRequested=(task.activityLog||[]).some(item=>item.action==="Help requested");
  const canWork=task.status==="In Progress";
  const canAskForHelp=!["Submitted for Review","Completed","Cancelled"].includes(task.status);
  const beforeStart=task.status==="Not Started";
  const repo=repositoryUrl||task.githubUrl||"";
  const repoAvailable=/^https?:\/\/\S+$/i.test(repo);
  const dueDate=task.due?new Date(`${task.due}T12:00:00`):null;
  const dueLabel=dueDate&&!Number.isNaN(dueDate.getTime())?dueDate.toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"}):task.due||"Not set";
  const beginWorking=async()=>{
    if(saving)return;
    setSaving(true);
    try{await update(task.id,{status:"In Progress"})}
    catch(error){flash(error instanceof Error?error.message:"Could not start this task. Please try again.")}
    finally{setSaving(false)}
  };
  const mutate=async(path:string,method:string,body:unknown,success:string)=>{
    setSaving(true);
    try{
      const response=await fetch(path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||"Task update failed.");
      await refresh(); flash(success);
    }catch(error){flash(error instanceof Error?error.message:"Task update failed");}
    finally{setSaving(false)}
  };
  const updateChecklist=async(itemId:string,completed:boolean,note="")=>{
    setSaving(true);
    try{
      const response=await fetch(`/api/tasks/${task.id}/checklist/${itemId}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({completed,comment:note.trim()})});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||"Could not update this checklist item.");
      await refresh();
      setCompletingItemId(null); setCompletionNote("");
      flash(completed?"Checklist item completed and progress posted.":"Checklist item reopened.");
    }catch(error){flash(error instanceof Error?error.message:"Could not update this checklist item.");}
    finally{setSaving(false)}
  };
  const chooseEvidence=async(files?:File[])=>{
    if(!files?.length)return;
    setUploading(true);
    try{
      const {archive:file,url}=await uploadZipped(files);
      setEvidenceFile(file); setEvidenceLabel(file.name); setEvidenceUrl(url); flash("Evidence file ready.");
    }catch(error){flash(error instanceof Error?error.message:"Could not upload evidence.");}
    finally{setUploading(false)}
  };
  const submitWork=async()=>{
    if(!summary.trim()||!validEvidenceUrl||!canWork||task.status==="Submitted for Review")return;
    setSaving(true);
    try{
      if(evidenceUrl.trim()){
        const evidenceResponse=await fetch(`/api/tasks/${task.id}/evidence`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({label:evidenceLabel.trim()||"Evidence",url:evidenceUrl.trim()})});
        const evidenceResult=await evidenceResponse.json();
        if(!evidenceResponse.ok)throw new Error(evidenceResult.error||"Could not attach evidence.");
      }
      const response=await fetch(`/api/tasks/${task.id}/submit`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({summary:summary.trim()})});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||"Could not send this task for review.");
      await refresh(); setSummary(""); setEvidenceUrl(""); setEvidenceFile(null); setShowSubmitForm(false); flash("Work sent for review.");
    }catch(error){flash(error instanceof Error?error.message:"Could not submit the work.");}
    finally{setSaving(false)}
  };
  const requestHelp=async()=>{
    if(!helpExplanation.trim())return;
    await mutate(`/api/tasks/${task.id}/help`,"POST",{category:helpCategory,explanation:helpExplanation.trim()},"Help request sent to your Manager.");
    setHelpOpen(false); setHelpExplanation("");
  };
  return <div className="task-detail task-detail-intern task-detail-work-page intern-task-simple">
    <BackButton onClick={onBack} label="Back to tasks"/>
    <header className="intern-simple-heading">
      <h1 className="title">{task.title}</h1>
      <div className="intern-simple-meta"><span>Due date <time dateTime={task.due||undefined}>{dueLabel}</time></span>{!beforeStart&&<Status s={task.status}/>}</div>
    </header>
    <section className="intern-simple-brief" aria-labelledby="intern-task-brief-title">
      <h2 id="intern-task-brief-title">Task brief</h2>
      <p>{task.description||task.deliverables||"No task brief was provided."}</p>
      {task.description&&task.deliverables&&task.description.trim()!==task.deliverables.trim()&&<div className="intern-simple-outcome"><h3>Expected outcome</h3><p>{task.deliverables}</p></div>}
    </section>
    <div className="intern-simple-repo"><span>Repository</span>{repoAvailable?<a href={repo} target="_blank" rel="noopener noreferrer"><Github size={16}/><span>{repo.replace(/^https?:\/\//i,"").replace(/\/$/,"")}</span><ArrowUpRight size={14}/></a>:<span className="intern-repo-missing">No repository link provided.</span>}</div>
    {task.status==="Changes Requested"&&feedback&&<section className="intern-feedback-banner"><strong>Changes requested by {feedback.authorName}</strong><p>{feedback.message}</p></section>}
    {task.status==="Blocked"&&task.blockerReason&&<div className="notice task-blocker">{task.blockerReason}</div>}
    {!beforeStart&&helpRequested&&canAskForHelp&&<div className="intern-help-indicator"><CircleHelp size={15}/> Help requested · your Manager has been notified.</div>}
    {canAskForHelp&&<div className="intern-primary-actions">
      {beforeStart&&<button className="btn primary intern-start-button" disabled={saving} onClick={()=>void beginWorking()}>{saving?"Starting…":"Start working"}</button>}
      {task.status==="Changes Requested"&&<button className="btn primary" disabled={saving} onClick={()=>void beginWorking()}>{saving?"Saving…":"Continue working"}</button>}
      {task.status==="Blocked"&&<button className="btn primary" disabled={saving} onClick={()=>void beginWorking()}>{saving?"Saving…":"Resume working"}</button>}
      {!beforeStart&&<button className="intern-simple-help" disabled={saving} onClick={()=>setHelpOpen(true)}><CircleHelp size={15}/> I need help</button>}
    </div>}
    {!beforeStart&&<div className="intern-work-sections">
      {Boolean(task.checklist?.length)&&<details className="intern-work-section intern-simple-checklist"><summary>Checklist <span>{task.checklist!.filter(item=>item.completed).length} / {task.checklist!.length} complete</span></summary><div className="intern-task-checklist">{task.checklist!.map(item=><div className={item.completed?"is-complete":""} key={item.id}><label><input type="checkbox" checked={item.completed} disabled={!canWork||saving} onChange={event=>{if(event.target.checked){setCompletingItemId(item.id);setCompletionNote("")}else{void updateChecklist(item.id,false)}}}/><span>{item.text}</span></label>{completingItemId===item.id&&<div className="intern-checklist-note"><textarea className="textarea" rows={2} value={completionNote} onChange={event=>setCompletionNote(event.target.value)} placeholder="What did you complete for this item?" disabled={saving} autoFocus/><div className="inline"><button className="btn" disabled={saving} onClick={()=>{setCompletingItemId(null);setCompletionNote("")}}>Cancel</button><button className="btn primary" disabled={!completionNote.trim()||saving} onClick={()=>void updateChecklist(item.id,true,completionNote)}>{saving?"Saving…":"Complete item"}</button></div></div>}</div>)}</div></details>}
      {(canWork||task.status==="Submitted for Review"||Boolean(task.evidence?.length))&&<section className="intern-work-section intern-submit-section"><div className="intern-section-heading"><div><h2>{canWork?"Submit for review":"Submission"}</h2></div></div>{task.evidence?.length?<div className="intern-evidence-list">{task.evidence.map(item=><a key={item.id} href={item.url} target="_blank" rel="noreferrer"><FileText size={14}/>{item.label}</a>)}</div>:null}{canWork&&!showSubmitForm&&<button className="btn primary intern-action" disabled={saving} onClick={()=>setShowSubmitForm(true)}>{hasPriorSubmission?"Resubmit work":"Submit completed work"}</button>}{canWork&&showSubmitForm&&<div className="intern-submit-form"><label className="form-label">What did you complete?<textarea className="textarea" rows={3} value={summary} onChange={event=>setSummary(event.target.value)} placeholder="A short summary is enough." disabled={saving} autoFocus/></label><details className="intern-optional-fields"><summary>Add evidence <span>Optional</span></summary><div><label className="form-label">Link<input className="input" type="url" value={evidenceUrl.startsWith("/api/assets/")?"":evidenceUrl} onChange={event=>{setEvidenceFile(null);setEvidenceUrl(event.target.value)}} placeholder="GitHub, Drive, Figma, or deployed URL" disabled={saving}/></label><div className="intern-file-row"><label className="btn">{uploading?"Uploading…":"Attach a file"}<input type="file" multiple hidden disabled={uploading||saving} onChange={event=>{void chooseEvidence(Array.from(event.target.files||[]));event.currentTarget.value=""}}/></label>{evidenceFile&&<span>{evidenceFile.name}</span>}</div>{evidenceUrl&&!validEvidenceUrl&&<small className="person-field-error">Enter a valid http(s) link.</small>}</div></details><div className="inline"><button className="btn" disabled={saving} onClick={()=>{setShowSubmitForm(false);setSummary("");setEvidenceUrl("");setEvidenceFile(null)}}>Cancel</button><button className="btn primary" disabled={!summary.trim()||!validEvidenceUrl||saving} onClick={submitWork}>{saving?"Sending…":hasPriorSubmission?"Resubmit":"Send for review"}</button></div></div>}{task.status==="Submitted for Review"&&<div className="intern-awaiting"><Check size={15}/> Sent for review. Your manager will review your work.</div>}</section>}
    </div>}
    {helpOpen&&<Modal title="I need help" onClose={()=>setHelpOpen(false)} footer={<><button className="btn" onClick={()=>setHelpOpen(false)}>Cancel</button><button className="btn primary" disabled={!helpExplanation.trim()||saving} onClick={requestHelp}>Send help request</button></>}><div className="form-grid"><p className="row-meta">What do you need help with?</p><label className="form-label">Reason<select className="select" value={helpCategory} onChange={event=>setHelpCategory(event.target.value)}>{["Requirements unclear","Technical blocker","Missing access or permissions","Waiting on someone","Deadline issue","Other"].map(option=><option key={option}>{option}</option>)}</select></label><label className="form-label">Short explanation<textarea className="textarea" rows={4} value={helpExplanation} onChange={event=>setHelpExplanation(event.target.value)} placeholder="Tell your Manager what you need." autoFocus/></label></div></Modal>}
  </div>;
}
  function TaskModal({functionNames,onClose,onSave,user,team,projects}:{functionNames?:string[];onClose:()=>void;onSave:(t:Task)=>Promise<void>;user:User;team:User[];projects:Project[]}){
    const projectNames=projects.map(project=>project.name);
    const [title,setTitle]=useState("");
    const [project,setProject]=useState(projectNames[0]||"");
     const [githubUrl,setGithubUrl]=useState(projects[0]?.githubUrl||"");
     const [departmentIds,setDepartmentIds]=useState<string[]>(user.department&&user.department!==UNASSIGNED_DEPARTMENT?[user.department]:[]);
     const [assigneeIds,setAssigneeIds]=useState<string[]>([]);
     const [taskLeadId,setTaskLeadId]=useState("");
     const [peopleSearch,setPeopleSearch]=useState("");
     const [step,setStep]=useState<1|2>(1);
    const [desc,setDesc]=useState("");
    const [checklistText,setChecklistText]=useState("");
       const [priority,setPriority]=useState<Task["priority"]>("Normal");
    const [due,setDue]=useState("");
    const [saving,setSaving]=useState(false); const [error,setError]=useState(""); const [attempted,setAttempted]=useState(false);
     const [openSection,setOpenSection]=useState<string|null>("progress");
     const toggleSection=(key:string)=>setOpenSection(current=>current===key?null:key);
     useEffect(()=>{const previousOverflow=document.body.style.overflow;document.body.style.overflow="hidden";return()=>{document.body.style.overflow=previousOverflow}},[]);
    const departmentOptions=functionNames?.length?[...functionNames]:[...OFFICIAL_DEPARTMENTS];
     // A manager can hand work to any direct report, including an intern whose
     // organisational function is recorded separately from the manager's.
     const people=team.filter(person=>isCurrentTeamMember(person)&&person.active!==false&&(departmentIds.includes(person.department)||(isManager(user)&&person.reportsTo===user.id)));
     const filteredPeople=people.filter(person=>!peopleSearch.trim()||[person.name,person.department,person.position,person.role].some(value=>value?.toLowerCase().includes(peopleSearch.trim().toLowerCase())));
    const validGithubUrl=/^https:\/\/(www\.)?github\.com\/.+/i.test(githubUrl.trim());
     const goToAssignment=()=>{setAttempted(true);setError("");if(!title.trim()){setError("Enter a task name.");return}if(!project){setError("Choose a project.");return}if(!validGithubUrl){setError("The selected project needs a valid GitHub link.");return}if(!due){setError("Choose a due date.");return}setAttempted(false);setStep(2)};
    const toggleDepartment=(name:string,checked:boolean)=>{
      const nextDepartments=checked?[...departmentIds,name]:departmentIds.filter(department=>department!==name);
      const nextAssignees=assigneeIds.filter(id=>{const person=team.find(item=>item.id===id);return Boolean(person&&nextDepartments.includes(person.department))});
      setDepartmentIds(nextDepartments); setAssigneeIds(nextAssignees);
      if(taskLeadId&&!nextAssignees.includes(taskLeadId))setTaskLeadId("");
    };
    const toggleAssignee=(id:string,checked:boolean)=>{
      setAssigneeIds(ids=>checked?[...ids,id]:ids.filter(item=>item!==id));
      if(!checked&&taskLeadId===id)setTaskLeadId("");
    };
       const save=async()=>{setAttempted(true);setError("");if(!title.trim()){setError("Enter a task name.");return}if(!project){setError("Choose a project.");return}if(!validGithubUrl){setError("The selected project needs a valid GitHub link.");return}if(!departmentIds.length){setError("Choose at least one function.");return}if(!due){setError("Choose a due date.");return}setSaving(true);try{await onSave({id:"",title:title.trim(),project,githubUrl:githubUrl.trim(),department:departmentIds[0],departmentIds,createdBy:user.id,status:"Not Started",assignee:assigneeIds[0],assigneeIds,taskLeadId:taskLeadId||undefined,priority,due,createdDate:currentDate(),description:desc.trim(),criteria:[],checklist:parseChecklistLines(checklistText).map((text)=>({id:"",text,completed:false}))})}catch(saveError){setError(saveError instanceof Error?saveError.message:"Unable to assign task. Please try again.")}finally{setSaving(false)}};
       return <Modal className="objective-modal task-create-modal" title={<span className="task-create-title"><span className="task-create-title-icon"><ClipboardList size={16}/></span><span><b>Create task</b><small>{step===1?"Set the brief and progress steps.":"Choose functions and assign people."}</small></span></span>} onClose={onClose} footer={step===1?<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={goToAssignment}>Next: Assign people <ChevronRight size={15}/></button></>:<><button className="btn" disabled={saving} onClick={()=>{setError("");setAttempted(false);setStep(1)}}>Back</button><button className="btn primary" disabled={saving} onClick={save}>{saving?"Creating…":"Create task"}</button></>}>
        <div className="task-create-progress" aria-label={`Step ${step} of 2`}>
          <div className={step===1?"is-active":"is-complete"}><span>{step===1?"1":<Check size={13}/>}</span><b>Task details</b></div>
          <i/>
          <div className={step===2?"is-active":""}><span>2</span><b>Assign people</b></div>
        </div>
       <div className="form-grid task-create-form" key={step}>
          {step===1?<div className="obj-form task-ios-form task-create-wide">
            <div className="obj-group">
              <input className="obj-title" autoFocus value={title} onChange={event=>setTitle(event.target.value)} placeholder="Task title" aria-label="Task title"/>
              <textarea className="obj-desc" rows={2} value={desc} onChange={event=>setDesc(event.target.value)} placeholder="What does good look like? Add a short brief." aria-label="Task description"/>
            </div>
            <div className="obj-group obj-rows">
              <section className="task-project-picker" aria-label="Project">
                <div className="task-project-picker-head"><span>Project</span><small>{project?"Selected":"Choose a project"}</small></div>
                <div className="obj-projects task-project-chips">{projects.map(item=>{const selected=project===item.name;return <button type="button" key={item.id} className={selected?"selected":""} aria-pressed={selected} onClick={()=>{setProject(item.name);setGithubUrl(item.githubUrl||"")}}><ProjectLogo project={item} size={30}/><span>{item.name}</span>{selected&&<Check size={14}/>}</button>})}{!projects.length&&<em>No active projects are available.</em>}</div>
                {attempted&&!project&&<span className="person-field-error">Choose a project.</span>}
              </section>
              <label className="obj-row"><span>Due date</span><input type="date" min={currentDate()} value={due} aria-invalid={attempted&&!due} onChange={event=>setDue(event.target.value)}/></label>
              <label className="obj-row"><span>Priority</span><select value={priority} onChange={event=>setPriority(event.target.value as Task["priority"])}>{["Low","Normal","High","Urgent"].map(value=><option key={value}>{value}</option>)}</select></label>
            </div>
            <div className="obj-group obj-rows">
              <ObjectiveFold label="Progress checklist" icon={<ListTodo size={16}/>} summary={parseChecklistLines(checklistText).length?`${parseChecklistLines(checklistText).length} steps`:"Optional"} open={openSection==="progress"} onToggle={()=>toggleSection("progress")}>
                <textarea className="obj-add" rows={4} value={checklistText} onChange={event=>setChecklistText(event.target.value)} placeholder={"Paste steps here, one per line…\nResearch the brief\nBuild the first draft\nShare for review"} aria-label="Progress checklist"/>
                <p className="obj-hint">Interns can tick each step and leave a progress note as they work.</p>
              </ObjectiveFold>
              <ObjectiveFold label="GitHub link" icon={<Github size={16}/>} summary={githubUrl?"Added":"Required"} open={openSection==="github"} onToggle={()=>toggleSection("github")}>
                <input className="input" type="url" value={githubUrl} aria-invalid={attempted&&!validGithubUrl} onChange={event=>setGithubUrl(event.target.value)} placeholder="https://github.com/organization/repository/issues/123"/>{attempted&&!validGithubUrl&&<span className="person-field-error">Enter a valid GitHub link.</span>}
              </ObjectiveFold>
            </div>
          </div>:<>
            <div className="task-create-assignment-intro task-create-wide"><b>Who should work on this?</b><span>Select functions first, then choose people from those teams.</span></div>
            <div className="form-label task-department-picker task-create-wide"><span>Functions * <small>{departmentIds.length} selected</small></span><div className="task-picker-results task-department-options">{departmentOptions.map(name=>{const required=isManager(user)&&name===user.department;return <label key={name}><input type="checkbox" checked={departmentIds.includes(name)} disabled={required} onChange={event=>toggleDepartment(name,event.target.checked)}/><span><b>{name}</b>{required&&<small>Your function is required</small>}</span></label>})}</div>{attempted&&!departmentIds.length&&<span className="person-field-error">Choose at least one function.</span>}</div>
            <div className="form-label task-assignee-picker task-create-wide"><span>People <small>{assigneeIds.length?`${assigneeIds.length} selected`:"Optional"}</small></span><input className="input" value={peopleSearch} onChange={event=>setPeopleSearch(event.target.value)} placeholder="Search team members…"/><div className="task-picker-results">{filteredPeople.map(person=><label key={person.id}><input type="checkbox" checked={assigneeIds.includes(person.id)} onChange={event=>toggleAssignee(person.id,event.target.checked)}/><span><b>{person.name}</b><small>{person.department} · {person.position||person.role}</small></span></label>)}{!filteredPeople.length&&<small className="task-picker-empty">Select a function to see available collaborators.</small>}</div></div>
            {assigneeIds.length>0&&<label className="form-label task-create-wide">Task lead <span className="task-create-optional">Optional</span><select className="select" value={taskLeadId} onChange={event=>setTaskLeadId(event.target.value)}><option value="">No task lead</option>{assigneeIds.map(id=>{const person=team.find(item=>item.id===id);return person?<option key={id} value={id}>{person.name} · {person.department}</option>:null})}</select></label>}
          </>}
        {error&&<span className="person-field-error" role="alert">{error}</span>}
      </div>
    </Modal>
  }
  function ProjectModal({user,team,onClose,onSave}:{user:User;team:User[];onClose:()=>void;onSave:(project:Omit<Project,"id">)=>void}){
    const [name,setName]=useState("");
    const [description,setDescription]=useState("");
    const [githubUrl,setGithubUrl]=useState("");
    const [logoUrl,setLogoUrl]=useState("");
    const [assigneeIds,setAssigneeIds]=useState<string[]>([]);
    const [peopleQuery,setPeopleQuery]=useState("");
    const people=team.filter(isCurrentTeamMember).sort((a,b)=>a.name.localeCompare(b.name));
    const normalizedPeopleQuery=peopleQuery.trim().toLowerCase();
    const filteredPeople=people.filter(person=>!normalizedPeopleQuery||[person.name,person.email,person.department,person.position,person.role].some(value=>value?.toLowerCase().includes(normalizedPeopleQuery)));
    const validUrl=/^https?:\/\/(www\.)?github\.com\/.+/i.test(githubUrl.trim());
    const readLogo=(file?:File)=>{if(!file)return;const reader=new FileReader();reader.onload=()=>setLogoUrl(String(reader.result));reader.readAsDataURL(file)};
    return <Modal title="Create project" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!name.trim()||!validUrl} onClick={()=>onSave({name:name.trim(),description:description.trim()||"Project workspace",githubUrl:githubUrl.trim(),logoUrl:logoUrl||undefined,assigneeIds,resources:[],active:true,status:"Active"})}>Create project</button></>}>
      <div className="form-grid">
        <label className="form-label">Project name<input className="input" value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Customer onboarding"/></label>
        <label className="form-label">Description<textarea className="textarea" rows={3} value={description} onChange={e=>setDescription(e.target.value)} placeholder="What outcome does this project deliver?"/></label>
        <label className="form-label">Project logo<input className="input" type="file" accept="image/*" onChange={e=>readLogo(e.target.files?.[0])}/>{logoUrl&&<img className="project-logo-preview" src={logoUrl} alt="Project logo preview"/>}</label>
        <label className="form-label">GitHub repository URL<input className="input" type="url" value={githubUrl} onChange={e=>setGithubUrl(e.target.value)} placeholder="https://github.com/olyxee/repository"/>{githubUrl&&!validUrl&&<span style={{color:"#9a453d"}}>Enter a valid GitHub URL.</span>}</label>
        {accessOf(user)==="Superadmin"&&<div className="form-label project-people-picker">
          <span>Assign people {assigneeIds.length>0&&<small>{assigneeIds.length} selected</small>}</span>
          <div className="project-people-search"><Search size={15}/><input value={peopleQuery} onChange={event=>setPeopleQuery(event.target.value)} placeholder="Search by name, function, or role" aria-label="Search people"/></div>
          <div className="project-people-results">{filteredPeople.map(person=><label key={person.id}><input type="checkbox" checked={assigneeIds.includes(person.id)} onChange={event=>setAssigneeIds(ids=>event.target.checked?[...ids,person.id]:ids.filter(id=>id!==person.id))}/><span><b>{person.name}</b><small>{person.department} · {person.position||person.role}{person.active===false?" · Inactive":""}</small></span></label>)}{filteredPeople.length===0&&<div className="workspace-empty">No people match your search.</div>}</div>
        </div>}
      </div>
    </Modal>
  }
 function PersonModal({functionNames,org,onChangeRole,user,team,tasks,person,lastSeen,online,initialDepartment,onOpenTask,onClose,onSave}:{functionNames?:string[];user:User;team:User[];tasks:Task[];person?:User;lastSeen:number;online:boolean;initialDepartment?:string;onOpenTask:(id:string)=>void;onClose:()=>void;onSave:(person:User)=>Promise<void>;org:OrgAccess;onChangeRole:(ref:string)=>void}){
  const orgManaged=Boolean(person?.orgManaged);
  const administrator=isAdmin(user);
  const editing=Boolean(person);
  const livePerson=Boolean(person&&"source" in person&&person.source==="Supabase");
  const intern=person?employmentOf(person)==="Intern":false;
  const canEditTitle=orgManaged&&org.can("org.approve");
   const targetIsManager=Boolean(person&&(person.accessRole==="Manager"||person.role==="Manager"));
   const superadminCanProvision=accessOf(user)==="Superadmin";
   const managerCanProvision=isManager(user)&&!targetIsManager&&Boolean(person&&(person.department===user.department||person.reportsTo===user.id));
    const canProvision=livePerson&&Boolean(person?.id)&&(superadminCanProvision||managerCanProvision);
    const canAdministerAccount=livePerson&&Boolean(person?.id)&&accessOf(user)==="Superadmin";
    const canAccessAccountPanel=canProvision||canAdministerAccount;
  const departmentOptions=[...(functionNames?.length?functionNames:OFFICIAL_DEPARTMENTS),UNASSIGNED_DEPARTMENT];
  const [name,setName]=useState(person?.name||"");
  const [email,setEmail]=useState(person?.email||"");
  const [position,setPosition]=useState(person?.position||"");
   const [department,setDepartment]=useState(person?.department||initialDepartment||(isManager(user)?user.department:departmentOptions[0]||""));
  const [employmentType,setEmploymentType]=useState<EmploymentType>(person?employmentOf(person):isManager(user)?"Intern":"Employee");
   const [accessRole,setAccessRole]=useState<AccessRole>(person?livePerson?(person.accessRole==="Manager"?"Manager":"Member"):accessOf(person):"Member");
  const [accountStatus,setAccountStatus]=useState<AccountStatus>(person?accountOf(person):"Active");
  const [reportsTo,setReportsTo]=useState(person?.reportsTo||(isManager(user)?user.id:""));
  const [provisioning,setProvisioning]=useState(false);
   const [credentials,setCredentials]=useState<{name:string;email:string;role:string;invitationStatus:string;message:string}|null>(null);
  const [opsRole,setOpsRole]=useState<AccessRole>(person?.opsRole||(targetIsManager?"Manager":"Member"));
  const [opsActive,setOpsActive]=useState(person?.opsActive!==false);
  const [savingAccount,setSavingAccount]=useState(false);
  const [deletingAccount,setDeletingAccount]=useState(false);
  const [deletingPerson,setDeletingPerson]=useState(false);
   const [savingPerson,setSavingPerson]=useState(false);
   const [saveError,setSaveError]=useState("");
   const [editMode,setEditMode]=useState(!person);
   const [activePanel,setActivePanel]=useState<"identity"|"organisation"|"access">("identity");
   const emailValid=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
     const managers=team.filter(member=>isManager(member)&&isCurrentTeamMember(member)&&member.active!==false&&accountOf(member)==="Active");
   const superadmins=team.filter(member=>accessOf(member)==="Superadmin"&&accountOf(member)==="Active");
   const departmentManager=isManager(user)&&!person?user:managers.find(manager=>manager.id!==person?.id&&manager.department===department);
   const personTasks=person?tasks.filter(task=>taskAssignees(task).includes(person.id)):[];
   const completedPersonTasks=personTasks.filter(task=>task.status==="Completed").length;
   const activePersonTasks=personTasks.filter(task=>!["Completed","Cancelled"].includes(task.status)).length;
   const taskProgress=personTasks.length?Math.round(completedPersonTasks/personTasks.length*100):0;
  const accessOptions:AccessRole[]=livePerson?["Manager","Member"]:administrator?["Superadmin","Admin","Manager","Member"]:["Member"];
   useEffect(()=>{
     if(accessRole==="Manager"){
       const superadmin=superadmins.find(member=>member.id!==person?.id);
       setReportsTo(superadmin?.id||"");
      }else if(employmentType==="Intern"){
        const manager=managers.find(member=>member.id!==person?.id&&member.department===department);
        setReportsTo(manager?.id||"");
     }
    },[accessRole,department,employmentType,person?.id,team]);
  const provision=async()=>{
    if(!person?.id)return;
    setProvisioning(true);
    const response=await fetch(`/api/people/${person.id}/ops-access`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(accessOf(user)==="Superadmin"?{role:opsRole}:{})});
    const result=await response.json();
    setProvisioning(false);
    if(!response.ok){window.alert(result.error||"Could not create Ops access");return}
    setCredentials(result);
  };
  const saveOpsAccount=async()=>{
    if(!person?.id)return;
    setSavingAccount(true);
    const response=await fetch(`/api/people/${person.id}/ops-account`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({role:opsRole,active:opsActive})});
    const result=await response.json();
    setSavingAccount(false);
    if(!response.ok){window.alert(result.error||"Could not update this Ops account");return}
    window.location.reload();
  };
  const deletePerson=async()=>{
    if(!person?.id||!window.confirm(`Delete ${person.name} permanently?\n\nThis removes their People directory record and Ops login. Their historical task and project activity will remain. This cannot be undone.`))return;
    setDeletingPerson(true);
    const response=await fetch(`/api/people/${person.id}`,{method:"DELETE"});
    const result=await response.json();
    setDeletingPerson(false);
    if(!response.ok){window.alert(result.error||"Could not delete this person");return}
    window.location.reload();
  };
  const shareMessage=credentials?`Hello ${credentials.name},\n\nYour Olyxee Ops account has been created. A secure account setup email was sent to ${credentials.email}. The setup link expires in 24 hours.\n\nRegards,\nOlyxee`:"";
  const emailShare=credentials?`mailto:${encodeURIComponent(credentials.email)}?subject=${encodeURIComponent("Your Olyxee Ops Account")}&body=${encodeURIComponent(shareMessage)}`:"#";
  const whatsappShare=credentials?`https://wa.me/?text=${encodeURIComponent(shareMessage)}`:"#";
   const savePerson=async()=>{setSavingPerson(true);setSaveError("");try{if(orgManaged&&canEditTitle&&person&&position.trim()&&position.trim()!==(person.position||"")){const input={subjectRef:person.id,title:position.trim()};const headers={"Content-Type":"application/json"};const preview=await fetch("/api/org/changes/preview",{method:"POST",headers,body:JSON.stringify({input})});const previewBody=await preview.json();if(!preview.ok)throw new Error(previewBody.error||"The job title could not be changed.");const applied=await fetch("/api/org/changes",{method:"POST",headers,body:JSON.stringify({input,expectedVersion:previewBody.version})});if(!applied.ok)throw new Error((await applied.json()).error||"The job title could not be changed.")}await onSave({...person,id:person?.id||"",name,email,position:position.trim(),department:isManager(user)&&!person?user.department:department,employmentType:isManager(user)&&!person?"Intern":employmentType,accessRole:isManager(user)&&!person?"Member":accessRole,accountStatus,reportsTo:isManager(user)&&!person?user.id:reportsTo} as User)}catch(cause){setSaveError(cause instanceof Error?cause.message:"Could not save this person.")}finally{setSavingPerson(false)}};
     const footer=editing&&!editMode?<><button className="btn" onClick={onClose}>Close</button>{administrator&&<button className="btn primary" onClick={()=>setEditMode(true)}><Pencil size={14}/> Edit profile</button>}</>:<><button className="btn" disabled={savingPerson} onClick={editing?()=>setEditMode(false):onClose}>Cancel</button><button className="btn primary" disabled={savingPerson||!name.trim()||!emailValid||!orgManaged&&(((isManager(user)&&!person)||employmentType==="Intern")&&!position.trim()||(!isManager(user)&&(accessRole==="Manager"||employmentType==="Intern")&&!reportsTo))} onClick={()=>void savePerson()}>{savingPerson?"Saving…":editing?"Save changes":isManager(user)?"Add intern":"Add person"}</button></>;
   return <Modal title={editing?(editMode?"Edit person":"Person profile"):"Add team member"} className={`person-modal ${editing?"":"person-modal-add"}`} onClose={onClose} footer={footer}>
     <div className="person-modal-content">
      {saveError&&<div className="person-field-error" role="alert">{saveError}</div>}
     {!editing?<div className="person-add-form">
       <p className="person-add-copy">Add their details and place them in the correct team.</p>
       <div className="person-add-fields">
         <label className="form-label person-field-wide">Full name<input className="input" autoFocus value={name} onChange={event=>setName(event.target.value)} placeholder="Full name"/></label>
         <label className="form-label person-field-wide">Email address<input className="input" type="email" value={email} onChange={event=>setEmail(event.target.value)} placeholder="name@example.com"/>{email&&!emailValid&&<span className="person-field-error">Enter a valid email address.</span>}</label>
          <label className="form-label person-field-wide">Role / job title<input className="input" value={position} disabled={orgManaged&&!canEditTitle} onChange={event=>setPosition(event.target.value)} placeholder="e.g. Software Developer, Designer, Content Creator" maxLength={120}/></label>
         <label className="form-label">Function<select className="select" value={department} disabled={!administrator||orgManaged} onChange={event=>setDepartment(event.target.value)}><option value="">Select a function</option>{departmentOptions.map(option=><option key={option}>{option}</option>)}</select></label>
         <label className="form-label">Employment<select className="select" value={employmentType} disabled={!administrator} onChange={event=>setEmploymentType(event.target.value as EmploymentType)}>{["Employee","Intern"].map(value=><option key={value}>{value}</option>)}</select></label>
         <label className="form-label">Access role<select className="select" value={accessRole} disabled={!administrator} onChange={event=>setAccessRole(event.target.value as AccessRole)}>{accessOptions.map(value=><option key={value}>{value}</option>)}</select></label>
         <label className="form-label">Account status<select className="select" value={accountStatus} onChange={event=>setAccountStatus(event.target.value as AccountStatus)}>{["Active","Suspended"].map(value=><option key={value}>{value}</option>)}</select></label>
         {accessRole==="Member"&&<label className="form-label person-field-wide">Reports to<select className="select" value={reportsTo} disabled={!administrator||employmentType==="Intern"||orgManaged} onChange={event=>setReportsTo(event.target.value)}><option value="">{employmentType==="Intern"&&!departmentManager?"No active manager in this function":"Unassigned"}</option>{managers.filter(manager=>administrator||manager.id===user.id).map(manager=><option key={manager.id} value={manager.id}>{manager.name}</option>)}</select>{employmentType==="Intern"&&<small className="person-field-help">Assigned automatically from the selected function.</small>}</label>}
         {accessRole==="Manager"&&<label className="form-label person-field-wide">Reports to<select className="select" value={reportsTo} disabled><option value="">{superadmins.length?"Select active Superadmin":"No active Superadmin available"}</option>{superadmins.map(superadmin=><option key={superadmin.id} value={superadmin.id}>{superadmin.name}</option>)}</select></label>}
       </div>
       <p className="person-add-footnote">Sign-in access can be created after the team member is added.</p>
     </div>:editMode?<div className="person-edit-form">
       <div className="person-edit-identity"><Avatar person={person!} size={44}/><span><b>{person!.name}</b><small>{person!.email}</small></span></div>
       {orgManaged&&<div className="notice org-person-note">Job title, function, employment type and reporting line are changed with <b>Change role</b>, so every change is recorded and the chart stays correct.{(org.can("org.approve")||org.can("org.propose"))&&<> <button type="button" className="btn" onClick={()=>onChangeRole(person!.id)}>{org.can("org.approve")?"Change role":"Propose change"}</button></>}</div>}
       <div className="person-add-fields">
         <label className="form-label person-field-wide">Full name<input className="input" value={name} onChange={event=>setName(event.target.value)} placeholder="Full name"/></label>
         <label className="form-label person-field-wide">Email address<input className="input" type="email" value={email} onChange={event=>setEmail(event.target.value)} placeholder="name@example.com"/>{email&&!emailValid&&<span className="person-field-error">Enter a valid email address.</span>}</label>
          {(intern||orgManaged)&&<label className="form-label person-field-wide">Role / job title<input className="input" value={position} disabled={orgManaged&&!canEditTitle} onChange={event=>setPosition(event.target.value)} placeholder="e.g. Software Developer, Designer, Content Creator" maxLength={120}/></label>}
         <label className="form-label">Function<select className="select" value={department} disabled={!administrator||orgManaged} onChange={event=>setDepartment(event.target.value)}><option value="">Select a function</option>{departmentOptions.map(option=><option key={option}>{option}</option>)}</select></label>
         <label className="form-label">Employment<select className="select" value={employmentType} disabled={livePerson||!administrator} onChange={event=>setEmploymentType(event.target.value as EmploymentType)}>{["Employee","Intern"].map(value=><option key={value}>{value}</option>)}</select></label>
         <label className="form-label">{livePerson?"Directory role":"Access role"}<select className="select" value={accessRole} disabled={!administrator||livePerson&&intern} onChange={event=>setAccessRole(event.target.value as AccessRole)}>{accessOptions.map(value=><option key={value}>{value}</option>)}</select></label>
         <label className="form-label">{livePerson?"Employment status":"Account status"}<select className="select" value={accountStatus} onChange={event=>setAccountStatus(event.target.value as AccountStatus)}>{["Active","Suspended"].map(value=><option key={value}>{value}</option>)}</select></label>
         {orgManaged&&person?<label className="form-label person-field-wide">Reports to<input className="input" disabled value={team.find(item=>item.id===person.reportsTo)?.name||"No reporting manager"}/></label>:<>{accessRole==="Member"&&<label className="form-label person-field-wide">Reports to<select className="select" value={reportsTo} disabled={!administrator||employmentType==="Intern"||orgManaged} onChange={event=>setReportsTo(event.target.value)}><option value="">{employmentType==="Intern"&&!departmentManager?"No active manager in this function":"Unassigned"}</option>{managers.filter(manager=>manager.id!==person?.id&&(administrator||manager.id===user.id)).map(manager=><option key={manager.id} value={manager.id}>{manager.name}</option>)}</select>{employmentType==="Intern"&&<small className="person-field-help">Assigned automatically from the selected function.</small>}</label>}
         {accessRole==="Manager"&&<label className="form-label person-field-wide">Reports to<select className="select" value={reportsTo} disabled><option value="">{superadmins.length?"Select active Superadmin":"No active Superadmin available"}</option>{superadmins.filter(superadmin=>superadmin.id!==person?.id).map(superadmin=><option key={superadmin.id} value={superadmin.id}>{superadmin.name}</option>)}</select></label>}</>}
       </div>
        {canAccessAccountPanel&&<details className="person-account-disclosure" open><summary>Account access</summary><div className="person-account-content">
          {canAdministerAccount&&person?.hasOpsAccess&&<><div className="account-management-grid"><label className="form-label">Ops role<select className="select" value={opsRole} onChange={event=>setOpsRole(event.target.value as AccessRole)}>{["Manager","Member"].map(value=><option key={value}>{value}</option>)}</select></label><label className="form-label">Sign-in access<select className="select" value={opsActive?"Active":"Suspended"} onChange={event=>setOpsActive(event.target.value==="Active")}><option>Active</option><option>Suspended</option></select></label></div><div className="account-management-actions"><button className="btn" type="button" disabled={savingAccount||deletingAccount} onClick={saveOpsAccount}>{savingAccount?"Saving…":"Save account access"}</button></div></>}
          <section className="access-provision"><div><b>{person?.hasOpsAccess?"Resend password invitation":"Create Ops access"}</b><p>Send a secure, single-use link that lets {person?.email} create their password. Passwords are never exposed in email.</p></div><button className="btn primary" type="button" disabled={provisioning} onClick={provision}>{provisioning?"Sending…":person?.hasOpsAccess?"Resend password link":"Create Ops access"}</button>{credentials&&<div className="access-credentials"><span><small>Login email</small><b>{credentials.email}</b></span><span><small>Password</small><b>{credentials.invitationStatus==="sent"?"Creation link sent":"Needs retry"}</b></span><div><button className="btn" type="button" onClick={()=>navigator.clipboard.writeText(shareMessage)}>Copy note</button><a className="btn" href={emailShare}>Open email</a><a className="btn" href={whatsappShare} target="_blank" rel="noreferrer">Share by WhatsApp</a></div></div>}</section>
          {accessOf(user)==="Superadmin"&&<div className="person-delete-row"><span><b>Delete person</b><small>Removes their directory record and login.</small></span><button className="btn" type="button" disabled={deletingPerson||deletingAccount||savingAccount} onClick={deletePerson}>{deletingPerson?"Deleting…":"Delete"}</button></div>}
       </div></details>}
      </div>:!editMode&&person?<div className="person-profile-view">
        <div className="person-profile-identity"><Avatar person={person} size={72}/><div><h3>{person.name}</h3><p>{person.email||"No email recorded"}</p><span className={`people-presence ${online?"online":""}`}>{online&&<i aria-hidden="true"/>}{online?"Online now":person.hasOpsAccess===false?"No Ops access":lastActivityLabel(lastSeen)}</span></div></div>
      <dl className="person-profile-details">
        <div><dt>Employment</dt><dd>{employmentOf(person)}</dd></div>
         <div><dt>Employment status</dt><dd>{accountOf(person)==="Suspended"?"Inactive":accountOf(person)}</dd></div>
        <div><dt>Access role</dt><dd>{accessOf(person)}</dd></div>
        <div><dt>Function</dt><dd>{person.department||"Unassigned"}</dd></div>
        <div><dt>Position</dt><dd>{person.position||"—"}</dd></div>
        <div><dt>Reports to</dt><dd>{team.find(manager=>manager.id===person.reportsTo)?.name||"Unassigned"}</dd></div>
         <div><dt>Sign-in access</dt><dd>{person.hasOpsAccess?(person.opsActive===false||accountOf(person)==="Suspended"?"Suspended — cannot sign in":"Enabled"):"Not set up"}</dd></div>
         <div><dt>Last active</dt><dd title={lastSeen?new Date(lastSeen).toLocaleString():undefined}>{online?"Online now":person.hasOpsAccess===false?"No Ops access":lastActivityLabel(lastSeen)}</dd></div>
        {person.contactDetails&&<div><dt>Contact</dt><dd>{person.contactDetails}</dd></div>}
        {person.githubUsername&&<div><dt>GitHub</dt><dd>@{person.githubUsername}</dd></div>}
      </dl>
       {canProvision&&<section className="access-provision person-profile-provision"><div><b>{person.hasOpsAccess?"Resend password invitation":"Create Ops access"}</b><p>Send a secure, single-use link that lets this person create their password. Passwords are never exposed in email.</p></div><button className="btn primary" type="button" disabled={provisioning} onClick={provision}>{provisioning?"Sending…":person.hasOpsAccess?"Resend password link":"Create Ops access"}</button>{credentials&&<div className="access-credentials"><span><small>Login email</small><b>{credentials.email}</b></span><span><small>Password</small><b>{credentials.invitationStatus==="sent"?"Creation link sent":"Needs retry"}</b></span><div><button className="btn" type="button" onClick={()=>navigator.clipboard.writeText(shareMessage)}>Copy note</button><a className="btn" href={emailShare}>Open email</a><a className="btn" href={whatsappShare} target="_blank" rel="noreferrer">Share by WhatsApp</a></div></div>}</section>}
       {canAdministerAccount&&<section className="access-provision person-profile-provision"><div><b>Delete person</b><p>Permanently remove this person from People and revoke their Ops login. Their historical work records will remain.</p></div><button className="btn danger" type="button" disabled={deletingPerson} onClick={deletePerson}>{deletingPerson?"Deleting person…":"Delete person"}</button></section>}
       <section className="person-progress" aria-label={`${person.name} task progress`}>
         <div className="person-progress-head"><span><small>Task progress</small><b>{taskProgress}% complete</b></span><strong>{completedPersonTasks}/{personTasks.length}</strong></div>
         <div className="person-progress-track"><span style={{width:`${taskProgress}%`}}/></div>
         <div className="person-progress-stats"><span><b>{activePersonTasks}</b> active</span><span><b>{completedPersonTasks}</b> completed</span><span><b>{personTasks.length}</b> total</span></div>
       </section>
       <section className="person-task-history"><div className="person-task-history-head"><span><b>Tasks worked on</b><small>Assigned work and delivery status</small></span><strong>{personTasks.length}</strong></div><div>{personTasks.slice().sort((a,b)=>b.due.localeCompare(a.due)).map(task=><button type="button" key={task.id} onClick={()=>onOpenTask(task.id)}><span><b>{task.title}</b><small>{task.project} · Due {task.due}</small></span><Status s={task.status}/><ChevronRight size={14}/></button>)}{!personTasks.length&&<div className="person-task-empty">No assigned tasks yet.</div>}</div></section>
     </div>:<>
     <div className={`person-modal-switcher ${canAccessAccountPanel?"has-access":"two-tabs"}`} role="group" aria-label="Person details sections">
       <button type="button" className={activePanel==="identity"?"active":""} aria-label="Identity: name and contact" aria-pressed={activePanel==="identity"} onClick={()=>setActivePanel("identity")}><span><b>Identity</b><small>Name and contact</small></span></button>
       <button type="button" className={activePanel==="organisation"?"active":""} aria-label="Organisation: role and reporting" aria-pressed={activePanel==="organisation"} onClick={()=>setActivePanel("organisation")}><span><b>Organisation</b><small>Role and reporting</small></span></button>
        {editing&&canAccessAccountPanel&&<button type="button" className={activePanel==="access"?"active":""} aria-label="Access: Ops account controls" aria-pressed={activePanel==="access"} onClick={()=>setActivePanel("access")}><span><b>Access</b><small>Ops account controls</small></span></button>}
     </div>
     {activePanel==="identity"&&<div className="person-modal-section person-modal-section-active">
      <div className="person-modal-section-head"><span><b>Profile</b><small>Basic contact details</small></span></div>
      <div className="person-modal-fields person-modal-fields-profile">
        <label className="form-label">Full name<input className="input" value={name} onChange={event=>setName(event.target.value)} placeholder="Full name"/></label>
        <label className="form-label">Email address<input className="input" type="email" value={email} onChange={event=>setEmail(event.target.value)} placeholder="name@example.com"/>{email&&!emailValid&&<span className="person-field-error">Enter a valid email address.</span>}</label>
      </div>
     </div>}
     {activePanel==="organisation"&&<div className="person-modal-section person-modal-section-active">
      <div className="person-modal-section-head"><span><b>Role & organisation</b><small>Where this person sits in Olyxee</small></span></div>
      {orgManaged&&person&&<div className="notice org-person-note">Title, function and reporting lines are managed in the organisation module.{(org.can("org.approve")||org.can("org.propose"))&&<> <button type="button" className="btn" onClick={()=>onChangeRole(person.id)}>{org.can("org.approve")?"Change role":"Propose change"}</button></>}</div>}
      <div className="person-modal-fields">
        <label className="form-label">Function<select className="select" value={department} disabled={!administrator||orgManaged} onChange={event=>setDepartment(event.target.value)}><option value="">Select a function</option>{departmentOptions.map(option=><option key={option}>{option}</option>)}</select></label>
        <label className="form-label">Employment type<select className="select" value={employmentType} disabled={livePerson||!administrator} onChange={event=>setEmploymentType(event.target.value as EmploymentType)}>{["Employee","Intern"].map(value=><option key={value}>{value}</option>)}</select></label>
        <label className="form-label">{livePerson?"People directory role":"Access role"}<select className="select" value={accessRole} disabled={!administrator||livePerson&&intern} onChange={event=>setAccessRole(event.target.value as AccessRole)}>{accessOptions.map(value=><option key={value}>{value}</option>)}</select></label>
        <label className="form-label">{livePerson?"Employment status":"Account status"}<select className="select" value={accountStatus} onChange={event=>setAccountStatus(event.target.value as AccountStatus)}>{["Active","Suspended"].map(value=><option key={value}>{value}</option>)}</select></label>
        {accessRole==="Member"&&<label className="form-label person-field-wide">Reports to<select className="select" value={reportsTo} disabled={!administrator} onChange={event=>setReportsTo(event.target.value)}><option value="">Unassigned</option>{managers.filter(manager=>manager.id!==person?.id&&(administrator||manager.id===user.id)).map(manager=><option key={manager.id} value={manager.id}>{manager.name}</option>)}</select></label>}
        {accessRole==="Manager"&&<label className="form-label person-field-wide">Reports to<select className="select" value={reportsTo} disabled><option value="">{superadmins.length?"Select an active Superadmin":"No active Superadmin available"}</option>{superadmins.filter(superadmin=>superadmin.id!==person?.id).map(superadmin=><option key={superadmin.id} value={superadmin.id}>{superadmin.name} · Superadmin</option>)}</select><small className="person-field-help">Managers automatically report to the active Superadmin account.</small></label>}
      </div>
     </div>}
     {activePanel==="access"&&<div className="person-modal-access-panel">
       {editMode&&canAdministerAccount&&person?.hasOpsAccess&&<section className="access-provision account-management">
        <div><b>Manage Ops account</b><p>Control this person’s role and sign-in access. These settings do not alter their employee record.</p></div>
        <div className="account-management-grid">
          <label className="form-label">Ops role<select className="select" value={opsRole} onChange={event=>setOpsRole(event.target.value as AccessRole)}>{["Admin","Manager","Member"].map(value=><option key={value}>{value}</option>)}</select></label>
          <label className="form-label">Sign-in access<select className="select" value={opsActive?"Active":"Suspended"} onChange={event=>setOpsActive(event.target.value==="Active")}><option>Active</option><option>Suspended</option></select></label>
        </div>
        <div className="account-management-actions"><button className="btn primary" type="button" disabled={savingAccount||deletingAccount} onClick={saveOpsAccount}>{savingAccount?"Saving…":"Save account access"}</button></div>
      </section>}
       {editMode&&canProvision&&!person?.hasOpsAccess&&<section className="access-provision">
         <div><b>Ops login access</b><p>The login will use <b>{person.email}</b>. A secure password setup link will be emailed and will expire after 24 hours.</p></div>
          {canAdministerAccount&&<label className="form-label">Ops role<select className="select" value={opsRole} onChange={event=>setOpsRole(event.target.value as AccessRole)}>{["Admin","Manager","Member"].map(value=><option key={value}>{value}</option>)}</select></label>}
          <button className="btn primary" type="button" disabled={provisioning} onClick={provision}>{provisioning?"Sending invitation…":credentials?"Resend invitation":"Create Ops login"}</button>
         {credentials&&<div className="access-credentials"><span><small>Login email</small><b>{credentials.email}</b></span><span><small>Invitation</small><b>{credentials.invitationStatus==="sent"?"Email sent":"Needs retry"}</b></span><div><button className="btn" type="button" onClick={()=>navigator.clipboard.writeText(shareMessage)}>Copy note</button><a className="btn" href={emailShare}>Open email</a><a className="btn" href={whatsappShare} target="_blank" rel="noreferrer">Share by WhatsApp</a></div></div>}
      </section>}
      {editMode&&canProvision&&person?.hasOpsAccess&&<section className="access-provision">
          <div><b>Reset account access</b><p>Send a new secure password setup link to <b>{person.email}</b>. Their current password remains active until they use the new link.</p></div>
          <button className="btn" type="button" disabled={provisioning} onClick={provision}>{provisioning?"Sending invitation…":"Send new setup link"}</button>
         {credentials&&<div className="access-credentials"><span><small>Login email</small><b>{credentials.email}</b></span><span><small>Invitation</small><b>{credentials.invitationStatus==="sent"?"Email sent":"Needs retry"}</b></span><div><button className="btn" type="button" onClick={()=>navigator.clipboard.writeText(shareMessage)}>Copy note</button><a className="btn" href={emailShare}>Open email</a><a className="btn" href={whatsappShare} target="_blank" rel="noreferrer">Share by WhatsApp</a></div></div>}
      </section>}
       {editMode&&canAdministerAccount&&<section className="person-delete-section">
         <div><b>Delete person permanently</b><p>Remove this person from the People database and revoke their Ops login. Historical work records are retained.</p></div>
        <button className="btn danger" type="button" disabled={deletingPerson||deletingAccount||savingAccount} onClick={deletePerson}>{deletingPerson?"Deleting person…":"Delete person"}</button>
      </section>}
       </div>}
       <div className="notice person-modal-note">{livePerson?"Changes are saved to the connected people database.":administrator?"Employment type, access permissions, and account status are managed independently.":"Managers can add members within their own function and manage their account status."}</div>
       </>}
    </div>
  </Modal>
 }
function BlockerModal({onClose,onSave}:{onClose:()=>void;onSave:(b:{reason:string;need:string;waitingFor:string;severity:"Low"|"Medium"|"High"|"Critical"})=>void}){const [reason,setReason]=useState("");const [need,setNeed]=useState("");const [waitingFor,setWaitingFor]=useState("");const [severity,setSeverity]=useState<"Low"|"Medium"|"High"|"Critical">("Medium");return <Modal title="Report blocker" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn danger" disabled={!reason||!need||!waitingFor} onClick={()=>onSave({reason,need,waitingFor,severity})}>Report blocker</button></>}><div className="form-grid"><label className="form-label">What is blocking you?<textarea className="textarea" rows={3} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Describe the constraint clearly."/></label><label className="form-label">What do you need?<input className="input" value={need} onChange={e=>setNeed(e.target.value)} placeholder="Access, decision, dependency, clarification..."/></label><label className="form-label">Who or what are you waiting for?<input className="input" value={waitingFor} onChange={e=>setWaitingFor(e.target.value)} placeholder="Team, person, or external dependency"/></label><label className="form-label">Severity<select className="select" value={severity} onChange={e=>setSeverity(e.target.value as typeof severity)}>{["Low","Medium","High","Critical"].map(x=><option key={x}>{x}</option>)}</select></label></div></Modal>}
function Modal({title,onClose,children,footer,className=""}:{title:React.ReactNode;onClose:()=>void;children:React.ReactNode;footer:React.ReactNode;className?:string}){return <div className="modal-back" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className={`modal ${className}`}><div className="modal-head"><b>{title}</b><button className="close" onClick={onClose}><X size={18}/></button></div><div className="modal-body">{children}</div><div className="modal-foot">{footer}</div></div></div>}
 function EmailAdminPanel({flash}:{flash:(s:string)=>void}){
   const [health,setHealth]=useState<any>(null); const [logs,setLogs]=useState<any[]>([]); const [busy,setBusy]=useState(false);
   const load=async()=>{try{const [h,l]=await Promise.all([fetch("/api/email-notifications/health"),fetch("/api/email-notifications?limit=25")]);const hj=await h.json();const lj=await l.json();if(!h.ok)throw new Error(hj.error||"Could not load email health");setHealth(hj);setLogs(lj.notifications||[])}catch(error){flash(error instanceof Error?error.message:"Could not load email status")}};
   useEffect(()=>{load()},[]);
   const test=async()=>{setBusy(true);try{const r=await fetch("/api/email-notifications/test",{method:"POST"});const body=await r.json();if(!r.ok)throw new Error(body.error||"Test email failed");flash("Test email sent successfully");await load()}catch(error){flash(error instanceof Error?error.message:"Test email failed")}finally{setBusy(false)}};
   const retry=async(id:string)=>{try{const r=await fetch(`/api/email-notifications/${id}/retry`,{method:"POST"});const body=await r.json();if(!r.ok)throw new Error(body.error||"Retry failed");flash(body.ok?"Email retry sent":"Email retry failed");await load()}catch(error){flash(error instanceof Error?error.message:"Email retry failed")}};
   return <div className="settings-email-admin"><div className="settings-section-head"><div><div className="eyebrow">Delivery operations</div><h3>Email notifications</h3><p>Notification-only delivery through Resend. Users take action inside Olyxee Ops.</p></div><button className="btn primary" disabled={busy} onClick={test}>{busy?"Sending…":"Send test email"}</button></div>
     <div className="settings-group email-health"><b>{health?.enabled&&health?.configured?"Operational":health?"Needs configuration":"Checking…"}</b><span>{health?`${health.successful||0} successful · ${health.failed||0} failed · ${health.pending||0} pending`:"Loading delivery status"}</span></div>
     <div className="email-log-list"><div className="settings-section-head"><div><h3>Recent email log</h3><p>Recipient addresses and provider IDs are shown for troubleshooting.</p></div></div>{logs.map(item=><div className="email-log-row" key={item.id}><span><b>{item.subject}</b><small>{item.recipientEmail} · {item.type}</small></span><span className={`badge ${["FAILED","BOUNCED","COMPLAINED"].includes(item.status)?"red":"green"}`}>{item.status}</span>{["FAILED","DISABLED"].includes(item.status)&&<button className="btn" onClick={()=>retry(item.id)}>Retry</button>}</div>)}{!logs.length&&<div className="empty">No email notifications have been recorded.</div>}</div>
   </div>;
 }
 function SettingsModal({user,team,setTeam,statuses,setStatuses,tasks,flash,onClose}:{user:User;team:User[];setTeam:React.Dispatch<React.SetStateAction<User[]>>;statuses:StaffStatus[];setStatuses:React.Dispatch<React.SetStateAction<StaffStatus[]>>;tasks:Task[];flash:(s:string)=>void;onClose:()=>void}){
    const [tab,setTab]=useState<"Status"|"Profile"|"Email">("Profile");
  const current=statuses.find(s=>s.userId===user.id)||{userId:user.id,availability:"Available" as Availability,start:"09:00",end:"17:30",note:"",updatedAt:""};
  const [outUntil,setOutUntil]=useState(current.outUntil||""); const [availability,setAvailability]=useState<Availability>(current.availability); const [start,setStart]=useState(current.start); const [end,setEnd]=useState(current.end); const [note,setNote]=useState(current.note);
  const [displayName,setDisplayName]=useState(user.name); const [avatarUrl,setAvatarUrl]=useState(user.avatarUrl||""); const [email,setEmail]=useState(user.email); const [contactDetails,setContactDetails]=useState(user.contactDetails||""); const [githubUsername,setGithubUsername]=useState(user.githubUsername||"");
   const [uploadingPhoto,setUploadingPhoto]=useState(false); const [photoFile,setPhotoFile]=useState<File|null>(null); const [savingProfile,setSavingProfile]=useState(false);
  const emailValid=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()); const githubValid=!githubUsername.trim()||/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(githubUsername.trim());
   const saveStatus=()=>{setStatuses(all=>[...all.filter(s=>s.userId!==user.id),{userId:user.id,availability,start,end,note,updatedAt:"Just now",outUntil:availability==="Out of office"&&outUntil?outUntil:undefined}]);flash(availability==="Out of office"?"You are marked as out of office.":"Status updated");onClose()};
     const saveProfile=async()=>{if(!displayName.trim()||!emailValid||!githubValid||uploadingPhoto)return;setSavingProfile(true);try{const response=await fetch("/api/me/profile",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({displayName:displayName.trim(),avatarUrl,contactDetails:contactDetails.trim(),githubUsername:githubUsername.trim()})});const saved=await response.json();if(!response.ok)throw new Error(saved.error||"Could not update profile");setAvatarUrl(saved.avatarUrl||"");setTeam(all=>all.map(person=>person.id===user.id?{...person,name:saved.displayName||displayName.trim(),contactDetails:saved.contactDetails||undefined,githubUsername:saved.githubUsername||undefined,avatarUrl:saved.avatarUrl||undefined}:person));flash("Profile saved");onClose()}catch(error){flash(error instanceof Error?error.message:"Could not update profile")}finally{setSavingProfile(false)}};
   const readImage=(file?:File)=>{
     if(!file)return;
     const problem=checkPhotoFile(file);
     if(problem){flash(problem);return}
     setPhotoFile(file);
   };
       const nav=[{id:"Profile" as const,label:"Profile",detail:"Photo and contact details",icon:UserRound},{id:"Status" as const,label:"Work status",detail:"Availability and hours",icon:Clock3},...(isAdmin(user)?[{id:"Email" as const,label:"Email delivery",detail:"Test and monitor notifications",icon:Bell}]:[])];
      return <Modal className="settings-dialog" title={<span className="settings-modal-title"><Settings size={18}/><span>Settings</span></span>} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Close</button>{tab==="Status"&&<button className="btn primary" onClick={saveStatus}>Save status</button>}{tab==="Profile"&&<button className="btn primary" disabled={!displayName.trim()||!emailValid||!githubValid||uploadingPhoto||savingProfile} onClick={saveProfile}>{uploadingPhoto?"Uploading photo…":savingProfile?"Saving…":"Save profile"}</button>}</>}>
      {photoFile&&<PhotoEditor file={photoFile} name={displayName||user.name} onCancel={()=>setPhotoFile(null)} onApply={result=>{setAvatarUrl(result);setPhotoFile(null);flash("Photo ready. Save profile to apply it.")}}/>}
      <div className="settings-layout">
        <aside className="settings-sidebar">{nav.map(item=>{const Icon=item.icon;return <button className={tab===item.id?"active":""} onClick={()=>setTab(item.id)} key={item.id}><span className="settings-tab-icon"><Icon size={17}/></span><span className="settings-tab-copy"><b>{item.label}</b><small>{item.detail}</small></span><ChevronRight className="settings-tab-chevron" size={14}/></button>})}</aside>
       <section className="settings-panel">
          <div className="settings-panel-content" key={tab}>
            {tab==="Email"?<EmailAdminPanel flash={flash}/>:tab==="Profile"?<><div className="settings-section-head"><div><div className="eyebrow">Personal profile</div><h3>Profile details</h3><p>Your details appear across projects, staff views, and assignments.</p></div></div><div className="settings-group profile-photo-row"><Avatar person={{...user,name:displayName,avatarUrl}} size={64}/><div><b>{displayName||user.name}</b><span>{employmentOf(user)} · {accessOf(user)} · {user.department}</span><label className="profile-photo-action">{uploadingPhoto?"Uploading…":"Change photo"}<input type="file" accept="image/*" disabled={uploadingPhoto} onChange={e=>readImage(e.target.files?.[0])}/></label>{avatarUrl&&<button type="button" disabled={uploadingPhoto} onClick={async()=>{try{const blob=await (await fetch(avatarUrl)).blob();setPhotoFile(new File([blob],"profile.jpg",{type:blob.type||"image/jpeg"}))}catch{flash("Could not open this photo")}}}>Adjust</button>}{avatarUrl&&<button type="button" disabled={uploadingPhoto} onClick={()=>setAvatarUrl("")}>Remove</button>}</div></div><div className="settings-group settings-fields"><label>Full name<span><input value={displayName} onChange={e=>setDisplayName(e.target.value)} placeholder="Your full name"/>{!displayName.trim()&&<small className="field-error">Enter your name</small>}</span></label><label>Email address<span className="locked-field"><input type="email" value={email} readOnly/><small>Your sign-in email is managed by an administrator</small></span></label><label>Contact number<span><input value={contactDetails} onChange={e=>setContactDetails(e.target.value)} placeholder="+27 00 000 0000"/></span></label><label>GitHub username<span className="input-prefix"><i>@</i><input value={githubUsername} onChange={e=>setGithubUsername(e.target.value)} placeholder="username"/></span>{githubUsername&&!githubValid&&<small className="field-error">Enter a valid GitHub username</small>}</label></div></>:<><div className="settings-section-head"><div><div className="eyebrow">Work presence</div><h3>Status and hours</h3><p>This is visible to your manager and administrators.</p></div></div><div className="settings-group settings-fields"><label>Availability<span><select value={availability} onChange={e=>setAvailability(e.target.value as Availability)}>{["Available","Busy","Out of office","Offline"].map(x=><option key={x}>{x}</option>)}</select></span></label>{availability==="Out of office"&&<label>Back on<span><input type="date" value={outUntil} min={todayKey(new Date())} onChange={e=>setOutUntil(e.target.value)}/><small className="settings-hint">Optional. You show as out of office until this date, even when you sign in. Leave it empty to stay out of office until you change it.</small></span></label>}<label>Working hours<span className="settings-time-pair"><input type="time" value={start} onChange={e=>setStart(e.target.value)}/><em>to</em><input type="time" value={end} onChange={e=>setEnd(e.target.value)}/></span></label><label>Current focus<span><textarea rows={3} maxLength={120} value={note} onChange={e=>setNote(e.target.value)} placeholder="What are you focused on?"/></span></label></div></>}
          </div>
       </section>
     </div>
  </Modal>
}
function ObjectiveProgress({objective,team,user,canTrack,onChange,flash}:{objective:WeeklyObjective;team:User[];user:User;canTrack:boolean;onChange:(objective:WeeklyObjective)=>void;flash:(message:string)=>void}){
  const [busy,setBusy]=useState<string|null>(null);
  const [note,setNote]=useState("");
  const items=objective.checklist||[];
  const percent=progressPercent(objective);
  const handed=(objective.assigneeIds||[]).length>0;
  const updates=[...(objective.updates||[])].reverse();
  const nameOf=(id?:string)=>id===user.id?"You":team.find(person=>person.id===id)?.name||"Someone";
  const stamp=(value?:string)=>value?new Date(value).toLocaleString(undefined,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"}):"";
  const send=async(action:Record<string,unknown>,key:string)=>{
    setBusy(key);
    try{
      const response=await fetch(`/api/objectives/${encodeURIComponent(objective.id)}/progress`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(action)});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload.error||"Could not save your progress.");
      onChange(payload.objective);
      return true;
    }catch(error){flash(error instanceof Error?error.message:"Could not save your progress.");return false}
    finally{setBusy(null)}
  };
  if(!items.length&&!handed&&!updates.length)return null;
  return <>
    {(items.length>0||handed)&&<section className="objective-track" aria-labelledby="objective-track-title">
      <div className="objective-track-head"><div><h2 id="objective-track-title">Steps</h2><p>{items.length?(canTrack?"Tick each step as it is done.":"Steps for this objective."):"No steps have been added yet."}</p></div>{percent!==null&&<span className="objective-track-percent">{percent}%</span>}</div>
      {percent!==null&&<div className="objective-track-bar" role="progressbar" aria-label="Checklist progress" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><span style={{width:`${percent}%`}}/></div>}
      {items.length>0?<ul className="objective-check-list">{items.map(item=><li key={item.id}><button type="button" className="objective-check" role="checkbox" aria-checked={item.done} aria-disabled={!canTrack||busy===item.id} onClick={()=>{if(canTrack&&busy!==item.id)void send({op:"toggle",itemId:item.id,done:!item.done},item.id)}}><span className="objective-check-box" aria-hidden="true"><Check size={14} strokeWidth={3}/></span><span className="objective-check-copy"><b>{item.text}</b>{item.done&&<small>Done by {nameOf(item.doneBy)}{item.doneAt?` · ${stamp(item.doneAt)}`:""}</small>}</span></button></li>)}</ul>:<div className="objective-track-empty">{canTrack?"Add steps from Edit so the people it is handed to can tick them off.":"The owner has not added steps yet."}</div>}
    </section>}
    {(handed||updates.length>0)&&<section className="objective-updates" aria-labelledby="objective-updates-title">
      <div className="objective-track-head"><div><h2 id="objective-updates-title">Progress updates</h2><p>Where things are at, in the words of the people doing the work.</p></div></div>
      {canTrack&&<form className="objective-update-form" onSubmit={event=>{event.preventDefault();const text=note.trim();if(!text||busy==="note")return;void send({op:"note",text},"note").then(done=>{if(done)setNote("")})}}><textarea value={note} maxLength={1000} placeholder="Share an update: what is done, what is next, anything in the way" onChange={event=>setNote(event.target.value)} aria-label="Progress update"/><div className="objective-update-actions"><small>{percent!==null?`${percent}% of the checklist is ticked`:"Visible to the owner and everyone this is handed to"}</small><button className="btn primary" type="submit" disabled={!note.trim()||busy==="note"}>{busy==="note"?"Posting…":"Post update"}</button></div></form>}
      {updates.length>0?<ul className="objective-update-list">{updates.map(update=>{const author=team.find(person=>person.id===update.authorId);return <li key={update.id}>{author?<Avatar person={author} size={34}/>:<span className="objective-owner-fallback"><UserRound size={16}/></span>}<div className="objective-update-copy"><header><b>{nameOf(update.authorId)==="You"?"You":update.authorName||nameOf(update.authorId)}</b><small>{stamp(update.at)}</small>{typeof update.percent==="number"&&<em>{update.percent}%</em>}</header><p>{update.text}</p></div></li>})}</ul>:<div className="objective-track-empty">No updates yet.</div>}
    </section>}
  </>;
}
function Review({objectives,objectiveId,team,tasks,projects,user,onBack,onShowList,onOpenTask,onOpenProject,onObjective,onEditObjective,setObjectives,flash}:{objectives:WeeklyObjective[];objectiveId?:string|null;team:User[];tasks:Task[];projects:Project[];user:User;onBack:()=>void;onShowList:()=>void;onOpenTask:(id:string)=>void;onOpenProject:(id:string)=>void;onObjective:(id:string)=>void;onEditObjective:(objective:WeeklyObjective)=>void;setObjectives:React.Dispatch<React.SetStateAction<WeeklyObjective[]>>;flash:(message:string)=>void}){
   const visibleObjectives=objectivesForUser(objectives,user,team);
  const owner=(objective:WeeklyObjective)=>team.find(person=>person.id===objective.managerId);
  const focused=objectiveId?visibleObjectives.find(objective=>objective.id===objectiveId):undefined;
  const [uploading,setUploading]=useState(false);
  const [uploadError,setUploadError]=useState("");
  const [removing,setRemoving]=useState(false);
  const [confirmingRemove,setConfirmingRemove]=useState(false);
   const [selectedObjectiveDepartment,setSelectedObjectiveDepartment]=useState("All");
  const focusedId=focused?.id;
  useEffect(()=>{
    if(!focusedId)return;
    const pull=()=>{fetch("/api/state/objectives").then(response=>response.ok?response.json():null).then(payload=>{if(payload&&Array.isArray(payload.value))setObjectives(current=>mergeRemoteProgress(current,payload.value))}).catch(()=>{})};
    const timer=window.setInterval(pull,15000);
    return ()=>window.clearInterval(timer);
  },[focusedId,setObjectives]);
  if(focused){
    const responsible=owner(focused);
    const objectiveDepartment=responsible?.department;
    const contributors=team.filter(person=>isCurrentTeamMember(person)&&person.active!==false&&objectiveDepartment&&person.department===objectiveDepartment).sort((a,b)=>Number(b.id===focused.managerId)-Number(a.id===focused.managerId)||a.name.localeCompare(b.name));
    const departmentWork=tasks.filter(task=>objectiveDepartment&&taskDepartments(task).includes(objectiveDepartment)&&task.status!=="Cancelled");
     const linkedProjects=(focused.projectIds||[]).map(id=>projects.find(project=>project.id===id)).filter((project):project is Project=>Boolean(project));
      const missingLinkedProjects=(focused.projectIds||[]).length-linkedProjects.length;
     const {supportingWork,completedCount,totalCount,taskProgress}=objectiveWorkFor(departmentWork,linkedProjects.map(project=>project.name),currentDate(),Boolean(focused.projectIds?.length));
     const canEdit=accessOf(user)==="Superadmin"||focused.managerId===user.id;
     const canUpload=accessOf(user)==="Superadmin"||focused.managerId===user.id;
     const updateManagerStatus=(status:ObjectiveStatus)=>{
       if(status==="Blocked"){
         const blockerMessage=window.prompt("What is blocking this weekly objective? This message will be sent to your reporting manager.")?.trim();
         if(!blockerMessage)return;
         setObjectives(items=>items.map(item=>item.id===focused.id?{...item,status,blockerMessage:blockerMessage.slice(0,1000),blockedAt:new Date().toISOString(),completedAt:undefined}:item));
         return;
       }
       setObjectives(items=>items.map(item=>item.id===focused.id?{...item,status,blockerMessage:undefined,blockedAt:undefined,completedAt:status==="Complete"?new Date().toISOString():undefined}:item));
     };
    const uploadResource=async(files?:File[])=>{
      if(!files?.length||!canUpload)return;
      setUploading(true);setUploadError("");
      try{
        const kind="document";
        const {archive:file,url}=await uploadZipped(files);
        const resource:WeeklyObjectiveResource={id:crypto.randomUUID(),name:file.name,kind,url,uploadedBy:user.name,uploadedAt:new Date().toISOString()};
        setObjectives(items=>items.map(item=>item.id===focused.id?{...item,resources:[...(item.resources||[]),resource]}:item));
      }catch(error){setUploadError(error instanceof Error?error.message:"Could not upload this resource.");}
      finally{setUploading(false);}
    };
     const removeObjective=async()=>{
        if(accessOf(user)!=="Superadmin"||removing)return;
       setRemoving(true);
       try{
         const remaining=objectives.filter(objective=>objective.id!==focused.id);
         const response=await fetch("/api/state/objectives",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({value:remaining})});
         const result=await response.json().catch(()=>({}));
         if(!response.ok)throw new Error(result.error||"Could not remove this weekly objective.");
         setObjectives(remaining);
         onShowList();
         flash("Weekly objective removed. Its linked tasks and progress are unchanged.");
       }catch(error){flash(error instanceof Error?error.message:"Could not remove this weekly objective.");}
       finally{setRemoving(false);setConfirmingRemove(false);}
     };
    return <div className={`weekly-review-page weekly-review-focused${employmentOf(user)==="Intern"?" intern-task-view":""}`}>
         <div className="focused-review-nav"><BackButton className="workspace-back" onClick={employmentOf(user)==="Intern"?onBack:onShowList} label={employmentOf(user)==="Intern"?"Back to home":"Back to objectives"}/><span>{employmentOf(user)==="Intern"?"My tasks / Task":"Weekly review / Objective"}</span><div className="focused-review-actions">{canEdit&&<button type="button" className="btn" onClick={()=>onEditObjective(focused)}><Pencil size={14}/> Edit</button>}{accessOf(user)==="Superadmin"&&(confirmingRemove?<span className="objective-remove-confirm" role="alertdialog" aria-label="Confirm delete"><small>Delete this objective? Linked projects, tasks and progress stay unchanged.</small><button type="button" className="btn danger objective-remove-button" disabled={removing} onClick={()=>void removeObjective()}><Trash2 size={14}/>{removing?"Deleting…":"Yes, delete"}</button><button type="button" className="btn" disabled={removing} onClick={()=>setConfirmingRemove(false)}>Cancel</button></span>:<button type="button" className="btn danger objective-remove-button" onClick={()=>setConfirmingRemove(true)}><Trash2 size={14}/> Delete objective</button>)}</div></div>
      <section className={`panel objective-detail-card status-${focused.status.toLowerCase().replace(/\s+/g,"-")}`}>
        <div className="focused-objective-heading"><div className="focused-objective-title">{linkedProjects[0]?<span className="focused-objective-icon objective-project-icon" aria-hidden="true"><ProjectLogo project={linkedProjects[0]} size={46}/></span>:<span className={`focused-objective-icon department-identity-icon ${departmentTone(objectiveDepartment)}`} aria-hidden="true"><DepartmentIcon department={objectiveDepartment} size={22}/></span>}<div><span className="eyebrow">{employmentOf(user)==="Intern"?linkedProjects.map(project=>project.name).join(" · ")||"Task":`Weekly objective · ${objectiveDepartment||"Unassigned function"}`}</span><h1>{focused.title}</h1><div className="focused-objective-chips"><Status s={focused.status}/><span className={`review-priority priority-${focused.priority.toLowerCase()}`}>{focused.priority} priority</span></div></div></div><div className="focused-objective-owner">{responsible?<Avatar person={responsible} size={34}/>:<span className="objective-owner-fallback"><UserRound size={16}/></span>}<span><small>Responsible manager</small><strong>{responsible?.name||"Unassigned"}</strong></span></div></div>
        {(()=>{const steps=focused.checklist||[];const ticked=steps.filter(step=>step.done).length;const percent=steps.length?Math.round(ticked/steps.length*100):focused.status==="Complete"?100:0;const due=dueSummary(focused.dueDate,currentDate(),focused.status==="Complete");const next=steps.find(step=>!step.done);return <div className={`objective-glance tone-${due.tone}`}>
          <span className="objective-ring" style={{"--done":percent} as React.CSSProperties} role="img" aria-label={`${percent}% complete`}><b>{percent}%</b></span>
          <span className="objective-glance-copy"><strong>{steps.length?`${ticked} of ${steps.length} steps done`:focused.status}</strong><small>{next&&focused.status!=="Complete"?`Next: ${next.text}`:steps.length?"Every step is ticked":"No steps added yet"}</small></span>
          <span className="objective-due"><b>{due.text}</b><small>{shortDay(focused.dueDate)}</small></span>
        </div>})()}
         <section className="focused-objective-projects" aria-labelledby="focused-objective-projects-title"><h2 id="focused-objective-projects-title" className="panel-kicker">Linked {linkedProjects.length===1?"project":"projects"}</h2><div className="focused-objective-project-list">{linkedProjects.map(project=><button type="button" key={project.id} className="focused-objective-project" onClick={()=>onOpenProject(project.id)} aria-label={`Open project ${project.name}`}><ProjectLogo project={project} size={38}/><span><strong>{project.name}</strong><small>Open project</small></span><ChevronRight size={15} aria-hidden="true"/></button>)}{missingLinkedProjects>0&&<span className="focused-objective-project-unavailable">{missingLinkedProjects} linked {missingLinkedProjects===1?"project is":"projects are"} unavailable.</span>}{!linkedProjects.length&&!missingLinkedProjects&&<span className="focused-objective-project-unavailable">No project is linked to this objective yet.</span>}</div></section>
        <div className="objective-detail-description"><span className="panel-kicker">What success looks like</span><p>{focused.description||"No outcome has been described yet."}</p></div>
        {(focused.assigneeIds||[]).length>0&&<section className="objective-handed" aria-label="Handed to"><span className="panel-kicker">Handed to</span><div className="objective-handed-people">{(focused.assigneeIds||[]).map(id=>{const person=team.find(item=>item.id===id);return person?<span className="objective-handed-person" key={id}><Avatar person={person} size={26}/>{person.name}<small>{person.position||employmentOf(person)}</small></span>:null})}</div></section>}
         <dl className="objective-detail-facts"><div><span className="objective-fact-icon"><Clock3 size={16}/></span><span><dt>Due date</dt><dd>{focused.dueDate}</dd></span></div><div><span className="objective-fact-icon"><ClipboardList size={16}/></span><span><dt>Created</dt><dd>{focused.createdDate}</dd></span></div></dl>
         {isManager(user)&&focused.managerId===user.id&&<div className="objective-control-row"><div className="objective-status-control"><span><span className="panel-kicker">Update objective status</span><small>Choose the next status for this objective.</small></span><span className="objective-status-actions"><button type="button" className="btn" disabled={focused.status==="In progress"} onClick={()=>updateManagerStatus("In progress")}><Clock3 size={14}/> In progress</button><button type="button" className="btn" disabled={focused.status==="Blocked"} onClick={()=>updateManagerStatus("Blocked")}><AlertTriangle size={14}/> Blocked</button><button type="button" className="btn primary" disabled={focused.status==="Complete"} onClick={()=>updateManagerStatus("Complete")}><Check size={14}/> Complete</button></span></div>{focused.status==="Blocked"&&focused.blockerMessage&&<div className="objective-blocker-message"><strong>Current blocker</strong><span>{focused.blockerMessage}</span></div>}</div>}
         
      </section>
      <ObjectiveProgress objective={focused} team={team} user={user} canTrack={canTrackObjective(focused,user.id)||accessOf(user)==="Superadmin"} onChange={updated=>setObjectives(items=>items.map(item=>item.id===updated.id?updated:item))} flash={flash}/>
      <section className="panel objective-resources-card" aria-labelledby="objective-resources-title">
        <div className="objective-resources-head"><div><span className="panel-kicker">Supporting material</span><h2 id="objective-resources-title">Resources</h2><p>Files attached to this objective for the team’s reference.</p></div>{canUpload&&<label className="btn primary objective-upload">{uploading?"Uploading…":"Upload file"}<Upload size={14}/><input hidden type="file" multiple disabled={uploading} onChange={event=>{void uploadResource(Array.from(event.target.files||[]));event.currentTarget.value=""}}/></label>}</div>
        {uploadError&&<div className="objective-upload-error" role="alert">{uploadError}</div>}
        {focused.resources?.length?<div className="objective-resource-list">{focused.resources.map(resource=><a className="objective-resource" key={resource.id} href={resource.url} target="_blank" rel="noreferrer"><span className="objective-resource-icon">{resource.kind==="image"?<Image size={17}/>:<FileText size={17}/>}</span><span className="objective-resource-copy"><strong>{resource.name}</strong><small>{resource.kind==="image"?"Image":"Document"} · {new Date(resource.uploadedAt).toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"})} · {resource.uploadedBy}</small></span><span className="objective-resource-action">Open <ChevronRight size={14}/></span></a>)}</div>:<div className="objective-resources-empty">No resources have been attached to this objective.</div>}
      </section>
    </div>;
  }
   const groups=objectiveGroupsFor(visibleObjectives,(objective:WeeklyObjective)=>owner(objective)?.department) as {department:string;objectives:WeeklyObjective[]}[];
   const selected=selectedObjectiveDepartment==="All"||groups.some(group=>group.department===selectedObjectiveDepartment)?selectedObjectiveDepartment:"All";
   const shownGroups=selected==="All"?groups:groups.filter(group=>group.department===selected);
   const shownCount=shownGroups.reduce((count,group)=>count+group.objectives.length,0);
   return <div className="weekly-review-page weekly-review-list-page">
     <div className="weekly-review-list-hero"><Header eyebrow="Weekly review" title="Objectives" subtitle="Browse the objectives available to you, organized by function."/><span className="weekly-review-list-badge"><FileCheck2 size={16}/><b>{visibleObjectives.length}</b><small>{visibleObjectives.length===1?"objective":"objectives"}</small></span></div>
     <nav className="objective-department-filters" aria-label="Filter objectives by function">
       <button type="button" className={selected==="All"?"active":""} aria-pressed={selected==="All"} onClick={()=>setSelectedObjectiveDepartment("All")}>All <span>{visibleObjectives.length}</span></button>
        {groups.map(group=><button type="button" key={group.department} className={selected===group.department?"active":""} aria-pressed={selected===group.department} onClick={()=>setSelectedObjectiveDepartment(group.department)}><span className={`department-identity-icon department-filter-icon ${departmentTone(group.department)}`}><DepartmentIcon department={group.department} size={15}/></span>{group.department} <span>{group.objectives.length}</span></button>)}
     </nav>
     <section className="panel objective-list-page">
       <div className="panel-head"><span><span className="panel-kicker">Browse</span><span className="panel-title">{selected==="All"?"All functions":"Function objectives"}</span></span><span className="mono">{shownCount} {shownCount===1?"objective":"objectives"}</span></div>
       <div className="objective-department-groups">{shownGroups.map((group,index)=><section className="objective-department-group" key={group.department} aria-labelledby={`objective-department-heading-${index}`}>
          <div className="objective-department-heading"><h2 id={`objective-department-heading-${index}`}><span className={`department-identity-icon department-heading-icon ${departmentTone(group.department)}`}><DepartmentIcon department={group.department} size={18}/></span>{group.department}</h2><span>{group.objectives.length} {group.objectives.length===1?"objective":"objectives"}</span></div>
          <div className="list">{group.objectives.map(objective=>{const responsible=owner(objective);return <article className={`objective-list-row status-${objective.status.toLowerCase().replace(/\s+/g,"-")}`} key={objective.id}>{(()=>{const project=projectOfObjective(objective,projects);return project?<span className="objective-list-icon objective-project-icon" aria-label={`${project.name} project`} title={project.name}><ProjectLogo project={project} size={40}/></span>:<span className={`objective-list-icon department-identity-icon ${departmentTone(responsible?.department)}`} aria-label={`${responsible?.department||"Unassigned"} function`} title={responsible?.department||"Unassigned function"}><DepartmentIcon department={responsible?.department} size={20}/></span>})()}<button type="button" className="row-main objective-list-open" onClick={()=>onObjective(objective.id)}><span className="objective-list-copy"><span className="row-title">{objective.title}</span><span className="objective-list-owner">{responsible?<Avatar person={responsible} size={22}/>:<span className="objective-owner-fallback"><UserRound size={13}/></span>}<span>{responsible?.name||"Unassigned"}{(()=>{const lead=objectiveTeamLeadId(objective);const name=lead?team.find(person=>person.id===lead)?.name:undefined;return name?<> · Team: {name}</>:null})()} · Due {objective.dueDate}</span></span></span><span className="objective-list-state"><Status s={objective.status}/><span className={`review-priority priority-${objective.priority.toLowerCase()}`}>{objective.priority}</span></span></button>{(accessOf(user)==="Superadmin"||objective.managerId===user.id)&&<button type="button" className="btn objective-list-edit" onClick={()=>onEditObjective(objective)} aria-label={`Edit ${objective.title}`}><Pencil size={14}/> <span>Edit</span></button>}<ChevronRight className="objective-list-chevron" size={16}/></article>})}</div>
       </section>)}{!groups.length&&<div className="empty"><strong>No weekly objectives</strong>No objectives are available to you yet.</div>}</div>
     </section>
   </div>;
}
function DepartmentPeoplePicker({department,hasManager,people,onClose,onMove,onCreate}:{department:string;hasManager:boolean;people:User[];onClose:()=>void;onMove:(person:User)=>Promise<void>;onCreate:()=>void}){
  const [query,setQuery]=useState("");
  const [movingId,setMovingId]=useState<string|null>(null);
  const [error,setError]=useState("");
  const filtered=people.filter(person=>`${person.name} ${person.email} ${person.department}`.toLowerCase().includes(query.trim().toLowerCase()));
  const move=async(person:User)=>{
    if(!window.confirm(`Move ${person.name} from ${person.department||"Unassigned"} to ${department}? Their staff department will change. Interns will report to an active manager in ${department}; existing tasks will not move.`))return;
    setMovingId(person.id);setError("");
    try{await onMove(person)}catch(cause){setError(cause instanceof Error?cause.message:"Could not add this person.")}
    finally{setMovingId(null)}
  };
  return <Modal title={`Add existing person to ${department}`} className="department-people-modal" onClose={()=>{if(!movingId)onClose()}} footer={<><button type="button" className="btn" disabled={Boolean(movingId)} onClick={onClose}>Close</button><button type="button" className="btn primary" disabled={Boolean(movingId)} onClick={onCreate}><UserPlus size={14}/> Create a new person</button></>}>
    <p className="department-picker-help">Choose someone already in People. Moving them changes their staff function, not their existing tasks.</p>
    <label className="department-picker-search"><Search size={16}/><input autoFocus value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search by name, email, or function" aria-label="Search people"/></label>
    {!hasManager&&<p className="department-picker-warning">To move or create an intern here, first assign an active Manager to this function in People.</p>}
    {error&&<p className="field-error" role="alert">{error}</p>}
    <div className="department-picker-list">{filtered.map(person=>{
      const blocked=employmentOf(person)==="Intern"&&!hasManager;
      return <div className="department-picker-person" key={person.id}><Avatar person={person} size={38}/><span><b>{person.name}</b><small>{person.department||"Unassigned"} · {employmentOf(person)}{blocked?" · Manager required":""}</small></span><button type="button" className="btn" disabled={Boolean(movingId)||blocked} onClick={()=>void move(person)}>{movingId===person.id?"Moving…":"Add"}</button></div>;
    })}{!filtered.length&&<div className="empty"><strong>No available people found</strong>Try another search or create a new person.</div>}</div>
  </Modal>;
}
function DepartmentModal({managers,existing,initial,onClose,onSave}:{managers:User[];existing:[string,string,string][];initial?:[string,string,string];onClose:()=>void;onSave:(value:{name:string;leaderRef:string;description:string})=>Promise<void>}){
   const [name,setName]=useState(initial?.[0]||"");
  const [leaderRef,setLeaderRef]=useState(managers.find(person=>person.name===initial?.[1])?.id||"");
  const [description,setDescription]=useState(initial?.[2]||"");
   const [saving,setSaving]=useState(false);
   const [error,setError]=useState("");
  const duplicate=existing.some(item=>item[0]!==initial?.[0]&&item[0].trim().toLowerCase()===name.trim().toLowerCase());
   const submit=async()=>{setSaving(true);setError("");try{await onSave({name:name.trim(),leaderRef,description:description.trim()})}catch(cause){setError(cause instanceof Error?cause.message:"Could not save this function.")}finally{setSaving(false)}};
   return <Modal title={initial?"Edit function":"Add function"} onClose={onClose} footer={<><button className="btn" onClick={onClose} disabled={saving}>Cancel</button><button className="btn primary" disabled={saving||name.trim().length<2||duplicate} onClick={()=>void submit()}>{saving?"Saving…":initial?"Save changes":"Add function"}</button></>}>
    <div className="form-grid">
       <label className="form-label">Function name<input className="input" value={name} maxLength={80} autoFocus onChange={event=>setName(event.target.value)} placeholder="e.g. Technology & Engineering"/>{duplicate&&<span className="field-error">A function with this name already exists.</span>}</label>
      <label className="form-label">Function leader<select className="select" value={leaderRef} onChange={event=>setLeaderRef(event.target.value)}><option value="">Unassigned</option>{managers.map(person=><option key={person.id} value={person.id}>{person.name}{person.position&&person.position!=="Title not set"?` · ${person.position}`:""}</option>)}</select></label>
      <label className="form-label">Responsibilities<textarea className="textarea" rows={3} maxLength={500} value={description} onChange={event=>setDescription(event.target.value)} placeholder="What is this function responsible for?"/></label>
       <div className="notice">Renaming a function or changing its leader keeps its people, tasks, objectives and history. Existing work keeps resolving to the same function. Appointing a new leader replaces the previous one in the history.</div>
       {error&&<div className="field-error" role="alert">{error}</div>}
    </div>
  </Modal>
}
// A manager can keep an objective or hand it to the leader of a team inside a function they lead (mirrors the server rule).
// People a viewer may hand a weekly objective to: the CEO anyone; everyone else the people who report to them and those in teams they lead.
function objectiveAssignable(me:User,team:User[],functions:FunctionInfo[]):User[]{
  const current=team.filter(person=>person.id!==me.id&&person.active!==false&&isCurrentTeamMember(person));
  let people=current;
  if(accessOf(me)!=="Superadmin"){const ids=new Set<string>(current.filter(person=>person.reportsTo===me.id).map(person=>person.id));for(const fn of functions)for(const unit of [fn,...fn.specialisations])if(unit.leader?.ref===me.id)unit.memberRefs.forEach(ref=>ids.add(ref));people=current.filter(person=>ids.has(person.id))}
  return people.slice().sort((a,b)=>Number(b.reportsTo===me.id)-Number(a.reportsTo===me.id)||a.name.localeCompare(b.name));
}
function objectiveOwnerChoices(me:User,team:User[],functions:FunctionInfo[]):User[]{const ids=new Set([me.id]);for(const fn of functions){if(fn.leader?.ref!==me.id)continue;for(const unit of [fn,...fn.specialisations])if(unit.leader?.ref)ids.add(unit.leader.ref)}const people=team.filter(person=>ids.has(person.id)&&isCurrentTeamMember(person));return people.some(person=>person.id===me.id)?people:[me,...people]}
// Teams an objective can be given to. The CEO can pick any team that has a leader; a function leader picks from the teams inside their
// function (or the whole function). Each picked team's leader receives their own copy, so every team tracks its own progress.
type ObjectiveTeam={id:string;label:string;leaderId:string;leaderName:string;whole:boolean};
function objectiveTeamChoices(me:User,functions:FunctionInfo[]):ObjectiveTeam[]{const all=accessOf(me)==="Superadmin"||accessOf(me)==="Admin";const out:ObjectiveTeam[]=[];for(const fn of functions){const mine=fn.leader?.ref===me.id;if(!all&&!mine)continue;if(fn.leader)out.push({id:fn.id,label:fn.specialisations.length?`${fn.name} (whole function)`:fn.name,leaderId:fn.leader.ref,leaderName:fn.leader.name,whole:true});for(const unit of fn.specialisations)if(unit.leader)out.push({id:unit.id,label:unit.name,leaderId:unit.leader.ref,leaderName:unit.leader.name,whole:false})}return out}
// One tappable row of the objective form; the details open underneath it, one at a time, so the form stays short.
function ObjectiveFold({label,icon,summary,open,onToggle,children}:{label:string;icon:React.ReactNode;summary:string;open:boolean;onToggle:()=>void;children:React.ReactNode}){
  return <div className={`obj-fold${open?" open":""}`}><button type="button" className="obj-row obj-fold-head" aria-expanded={open} onClick={onToggle}><span className="obj-fold-label"><i>{icon}</i>{label}</span><span className="obj-fold-summary">{summary}<ChevronRight size={15} aria-hidden="true"/></span></button>{open&&<div className="obj-fold-body">{children}</div>}</div>;
}
function ObjectiveModal({objective,managers,teams,projects,assignable,meId,meName,onClose,onSave}:{objective?:WeeklyObjective;managers:User[];teams:ObjectiveTeam[];projects:Project[];assignable:User[];meId:string;meName:string;onClose:()=>void;onSave:(objective:Omit<WeeklyObjective,"id"|"createdBy"|"createdDate">)=>void}){
  const [title,setTitle]=useState(objective?.title||"");
  const [description,setDescription]=useState(objective?.description||"");
  const [managerId,setManagerId]=useState(objective?.managerId||managers[0]?.id||"");
  const [projectIds,setProjectIds]=useState<string[]>(objective?.projectIds||[]);
  const [teamPick,setTeamPick]=useState<string[]>([]);
  const byTeams=!objective&&teams.length>0;
  const [priority,setPriority]=useState<WeeklyObjective["priority"]>(objective?.priority||"High");
  const [dueDate,setDueDate]=useState(objective?.dueDate||"");
  const status=objective?.status||"Not started";
  const [assigneeIds,setAssigneeIds]=useState<string[]>(objective?.assigneeIds||[]);
  const [checklist,setChecklist]=useState<ObjectiveChecklistItem[]>(objective?.checklist||[]);
  const [newItem,setNewItem]=useState("");
  const [open,setOpen]=useState<string|null>(null);
  const toggleOpen=(key:string)=>setOpen(current=>current===key?null:key);
  const [resources,setResources]=useState<WeeklyObjectiveResource[]>(objective?.resources||[]);
  const [uploading,setUploading]=useState(false);
  const [uploadError,setUploadError]=useState("");
  const attach=async(files:File[])=>{
    if(!files.length)return;
    setUploading(true);setUploadError("");
    try{
      const {archive,url}=await uploadZipped(files);
      setResources(current=>[...current,{id:crypto.randomUUID(),name:archive.name,kind:"document",url,uploadedBy:meName,uploadedAt:new Date().toISOString()}]);
    }catch(error){setUploadError(error instanceof Error?error.message:"Could not upload these files.")}
    finally{setUploading(false)}
  };
  const addSteps=(text:string)=>{const steps=parseChecklistLines(text,checklist.map(item=>item.text));if(!steps.length)return 0;const room=30-checklist.length;const stamp=Date.now().toString(36);setChecklist(items=>[...items,...steps.slice(0,room).map((step,index)=>({id:`ck-${stamp}-${items.length+index}`,text:step,done:false}))]);return Math.min(steps.length,room)};
  const addItem=()=>{if(addSteps(newItem)>0)setNewItem("")};
  const descriptionSteps=parseChecklistLines(description,checklist.map(item=>item.text));
  // what still has to be filled in before the objective can be sent, said next to the button
  const missing=missingForObjective({title,projectIds,dueDate,needsOwner:!byTeams,ownerId:managerId});
  return <Modal className="objective-modal" title={objective?"Edit weekly objective":"Create weekly objective"} onClose={onClose} footer={<>{missing&&<span className="obj-missing" id="obj-missing" role="status">{missing}</span>}<button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={Boolean(missing)} aria-describedby={missing?"obj-missing":undefined} title={missing||undefined} onClick={()=>{const typed=parseChecklistLines(newItem,checklist.map(item=>item.text));const pending=typed.length?[...checklist,...typed.slice(0,Math.max(0,30-checklist.length)).map((step,index)=>({id:`ck-${Date.now().toString(36)}-${checklist.length+index}`,text:step,done:false}))]:checklist;const base={title:title.trim(),description:description.trim(),projectIds,priority,dueDate,status,...(assigneeIds.length||objective?.assigneeIds?.length?{assigneeIds}:{}),...(pending.length||objective?.checklist?.length?{checklist:pending}:{}),...(resources.length||objective?.resources?.length?{resources}:{})};if(byTeams){const {assigneeIds:handed,...forTeams}=base;for(const id of teamPick){const team=teams.find(item=>item.id===id);if(team)onSave({...forTeams,managerId:team.leaderId,teamId:team.id})}if(handed?.length)onSave({...forTeams,assigneeIds:handed,managerId:meId});else if(!teamPick.length)onSave({...forTeams,managerId:meId})}else onSave({...base,managerId})}}>{objective?"Save changes":"Create objective"}</button></>}>
    <div className="obj-form">
      <div className="obj-group">
        <input className="obj-title" value={title} placeholder="Objective title" aria-label="Objective title" onChange={event=>setTitle(event.target.value)}/>
        <textarea className="obj-desc" rows={2} value={description} placeholder="Description / outcome" aria-label="Description or outcome" onChange={event=>setDescription(event.target.value)}/>
      </div>

      <section className="obj-section" aria-label="Project">
        <h3>Project <small>{projectIds.length?`${projectIds.length} selected`:"Pick at least one"}</small></h3>
        <div className="obj-projects">{projects.map(project=>{const selected=projectIds.includes(project.id);return <button type="button" key={project.id} className={selected?"selected":""} aria-pressed={selected} onClick={()=>setProjectIds(current=>selected?current.filter(id=>id!==project.id):[...current,project.id])}><ProjectLogo project={project} size={26}/><span>{project.name}</span>{selected&&<Check size={14}/>}</button>})}{!projects.length&&<em>No active projects are available.</em>}</div>
      </section>

      <div className="obj-group obj-rows">
        <div className="obj-row"><span>Priority</span><div className="obj-segment" role="radiogroup" aria-label="Priority">{(["Critical","High","Medium","Low"] as const).map(value=><button type="button" role="radio" aria-checked={priority===value} className={priority===value?"on":""} key={value} onClick={()=>setPriority(value)}>{value}</button>)}</div></div>
        <label className="obj-row"><span>Due</span><input type="date" value={dueDate} onChange={event=>setDueDate(event.target.value)}/></label>
        {!byTeams&&<label className="obj-row"><span>Owner</span><select value={managerId} onChange={event=>setManagerId(event.target.value)}><option value="">Select a person</option>{managers.map(manager=><option key={manager.id} value={manager.id}>{manager.name}</option>)}</select></label>}
      </div>

      <div className="obj-group obj-rows">
        {byTeams&&<ObjectiveFold label="Teams" icon={<Users size={16}/>} summary={teamPick.length?`${teamPick.length} selected`:"Choose"} open={open==="teams"} onToggle={()=>toggleOpen("teams")}>
          <p className="obj-hint">Each team’s leader gets their own copy and tracks it separately.</p>
          <div className="obj-pick-list">{teams.map(team=>{const selected=teamPick.includes(team.id);return <button type="button" className={selected?"selected":""} aria-pressed={selected} key={team.id} onClick={()=>setTeamPick(current=>selected?current.filter(id=>id!==team.id):[...current,team.id])}><span><b>{team.label}</b><small>Led by {team.leaderName}</small></span>{selected&&<Check size={15}/>}</button>})}</div>
        </ObjectiveFold>}
        {assignable.length>0&&<ObjectiveFold label="Hand to people" icon={<UserRound size={16}/>} summary={assigneeIds.length?assignable.filter(person=>assigneeIds.includes(person.id)).map(person=>person.name.split(" ")[0]).slice(0,2).join(", ")+(assigneeIds.length>2?` +${assigneeIds.length-2}`:""):"None"} open={open==="people"} onToggle={()=>toggleOpen("people")}>
          <p className="obj-hint">They see this objective, tick off the checklist and post progress.{byTeams?" This creates one objective owned by you.":""}</p>
          <div className="obj-pick-list">{assignable.map(person=>{const selected=assigneeIds.includes(person.id);return <button type="button" key={person.id} className={selected?"selected":""} aria-pressed={selected} onClick={()=>setAssigneeIds(current=>selected?current.filter(id=>id!==person.id):[...current,person.id])}><Avatar person={person} size={30}/><span><b>{person.name}</b><small>{person.reportsTo===meId?"Reports to you":person.position||employmentOf(person)}</small></span>{selected&&<Check size={15}/>}</button>})}</div>
        </ObjectiveFold>}
        <ObjectiveFold label="Checklist" icon={<ListTodo size={16}/>} summary={checklist.length?`${checklist.length} ${checklist.length===1?"step":"steps"}`:"Add"} open={open==="checklist"} onToggle={()=>toggleOpen("checklist")}>
          {checklist.length>0&&<ol className="obj-steps">{checklist.map(item=><li key={item.id}><span>{item.text}</span><button type="button" aria-label={`Remove ${item.text}`} onClick={()=>setChecklist(items=>items.filter(entry=>entry.id!==item.id))}><X size={14}/></button></li>)}</ol>}
          <textarea className="obj-add" rows={2} value={newItem} maxLength={4000} placeholder="Paste your steps here, one per line" aria-label="Add checklist steps" onChange={event=>setNewItem(event.target.value)} onPaste={event=>{const text=event.clipboardData.getData("text");if(/\r?\n/.test(text.trim())){event.preventDefault();addSteps(text)}}} onKeyDown={event=>{if(event.key==="Enter"&&!event.shiftKey){event.preventDefault();addItem()}}}/>
          <div className="obj-actions"><button type="button" className="obj-pill" disabled={!parseChecklistLines(newItem,checklist.map(item=>item.text)).length||checklist.length>=30} onClick={addItem}><Plus size={13}/> Add</button>{descriptionSteps.length>=2&&checklist.length<30&&<button type="button" className="obj-pill" onClick={()=>addSteps(description)}><ListTodo size={13}/> Use the {Math.min(descriptionSteps.length,30-checklist.length)} lines from the description</button>}</div>
        </ObjectiveFold>
        <ObjectiveFold label="Documents" icon={<FileText size={16}/>} summary={uploading?"Uploading…":resources.length?`${resources.length} attached`:"Attach"} open={open==="files"} onToggle={()=>toggleOpen("files")}>
          {resources.length>0&&<ul className="obj-files">{resources.map(resource=><li key={resource.id}><FileText size={15}/><span>{resource.name}</span><button type="button" aria-label={`Remove ${resource.name}`} onClick={()=>setResources(current=>current.filter(item=>item.id!==resource.id))}><X size={14}/></button></li>)}</ul>}
          {uploadError&&<div className="objective-upload-error" role="alert">{uploadError}</div>}
          <label className={`obj-pill${uploading?" disabled":""}`}><Upload size={13}/> {uploading?"Uploading…":"Attach files"}<input hidden type="file" multiple disabled={uploading} onChange={event=>{void attach(Array.from(event.target.files||[]));event.currentTarget.value=""}}/></label>
          <p className="obj-hint">Anyone you hand this to can open them. Up to 4 MB.</p>
        </ObjectiveFold>
      </div>
    </div>
  </Modal>
}
