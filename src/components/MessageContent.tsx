import type {
  MessagePart,
  PlanView,
  ProjectView,
  VerifyView,
} from "../../shared/message-parts"
import { plural } from "../lib/format"
import { Icon, type IconName } from "./Icon"
import { MarkdownText } from "./MarkdownText"

interface MessageContentProps {
  parts: MessagePart[]
}

export function MessageContent({ parts }: MessageContentProps) {
  return (
    <>
      {parts.map((part, index) => {
        if (part.type === "text") {
          return (
            <MarkdownText
              key={`text-${index}`}
              text={part.text}
              className="message__text"
            />
          )
        }
        if (part.type === "plan") {
          return <PlanBlock key={`plan-${index}`} plan={part.plan} raw={part.raw} />
        }
        if (part.type === "project") {
          return (
            <ProjectBlock key={`project-${index}`} project={part.project} raw={part.raw} />
          )
        }
        return <VerifyBlock key={`verify-${index}`} verify={part.verify} raw={part.raw} />
      })}
    </>
  )
}

function BlockHead({
  icon,
  label,
  meta,
}: {
  icon: IconName
  label: string
  meta?: string
}) {
  return (
    <header className="data-block__head">
      <span className="data-block__icon">
        <Icon name={icon} size={15} />
      </span>
      <span className="data-block__label">{label}</span>
      {meta ? <span className="data-block__meta">{meta}</span> : null}
    </header>
  )
}

function PlanBlock({ plan, raw }: { plan: PlanView | null; raw: string }) {
  if (!plan) {
    return (
      <RawBlock
        icon="layers"
        label="Plan"
        meta="unparsed"
        raw={raw}
        className="data-block--plan"
      />
    )
  }

  return (
    <section className="data-block data-block--plan">
      <BlockHead icon="layers" label="Plan" meta={plural(plan.steps.length, "subtask")} />
      {plan.goal ? <p className="data-block__lead">{plan.goal}</p> : null}
      {plan.context ? (
        <details className="data-block__fold">
          <summary>
            <Icon name="scan" size={14} />
            Plan context
            <Icon name="chevron-down" size={14} className="data-fold__chevron" />
          </summary>
          <p>{plan.context}</p>
        </details>
      ) : null}
      {plan.steps.length > 0 ? (
        <ol className="data-steps">
          {plan.steps.map((step) => (
            <li key={step.id} className="data-step">
              <span className="data-step__id">{step.id}</span>
              <div className="data-step__body">
                <h3 className="data-step__title">{step.title}</h3>
                {step.dependsOn.length > 0 || step.files.length > 0 ? (
                  <div className="data-step__meta">
                    {step.dependsOn.length > 0 ? (
                      <span className="subtask__deps">
                        after
                        {step.dependsOn.map((dep) => (
                          <span key={dep} className="dep-chip">
                            {dep}
                          </span>
                        ))}
                      </span>
                    ) : null}
                    {step.files.slice(0, 5).map((file) => (
                      <code key={file} className="file-chip">
                        {file}
                      </code>
                    ))}
                    {step.files.length > 5 ? (
                      <span className="file-chip">+{step.files.length - 5}</span>
                    ) : null}
                  </div>
                ) : null}
                {step.instructions || step.acceptance ? (
                  <details className="data-step__details">
                    <summary>
                      Instructions and acceptance
                      <Icon name="chevron-down" size={14} />
                    </summary>
                    {step.instructions ? (
                      <p className="data-step__instructions">{step.instructions}</p>
                    ) : null}
                    {step.acceptance ? (
                      <p className="data-step__acceptance">
                        <span>Done when</span> {step.acceptance}
                      </p>
                    ) : null}
                  </details>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {plan.verify ? (
        <p className="data-block__note">
          <span>Verify</span> {plan.verify}
        </p>
      ) : null}
    </section>
  )
}

function ProjectBlock({
  project,
  raw,
}: {
  project: ProjectView | null
  raw: string
}) {
  if (!project) {
    return (
      <RawBlock
        icon="scan"
        label="Project brief"
        meta="unparsed"
        raw={raw}
        className="data-block--project"
      />
    )
  }
  return (
    <section className="data-block data-block--project">
      <BlockHead
        icon="scan"
        label="Project brief"
        meta={plural(project.brief.length, "character")}
      />
      <MarkdownText text={project.brief} className="data-block__copy" />
    </section>
  )
}

function VerifyBlock({ verify, raw }: { verify: VerifyView | null; raw: string }) {
  if (!verify) {
    return (
      <RawBlock
        icon="check-circle"
        label="Verification"
        meta="unparsed"
        raw={raw}
        className="data-block--verify"
      />
    )
  }
  const tone =
    verify.passed === true ? "good" : verify.passed === false ? "bad" : "idle"
  return (
    <section className={`data-block data-block--verify data-block--${tone}`}>
      <header className="data-block__head">
        <span className="data-block__icon">
          <Icon name={verify.passed === false ? "alert" : "check-circle"} size={15} />
        </span>
        <span className="data-block__label">Verification</span>
        <span className={`status-chip status-chip--${tone}`}>
          {verify.passed === true ? "Passed" : verify.passed === false ? "Failed" : "Report"}
        </span>
      </header>
      {verify.summary ? (
        <MarkdownText text={verify.summary} className="data-block__copy" />
      ) : null}
      {verify.issues.length > 0 ? (
        <ul className="issue-list">
          {verify.issues.map((issue, index) => (
            <li key={`${issue}-${index}`}>{issue}</li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

function RawBlock({
  icon,
  label,
  meta,
  raw,
  className,
}: {
  icon: IconName
  label: string
  meta: string
  raw: string
  className: string
}) {
  return (
    <section className={`data-block ${className}`}>
      <BlockHead icon={icon} label={label} meta={meta} />
      <pre className="data-block__raw">{raw || "Empty payload"}</pre>
    </section>
  )
}
