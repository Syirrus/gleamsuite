{{- define "gleamsuite.labels" -}}
app.kubernetes.io/name: gleamsuite
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}

{{- define "gleamsuite.secretName" -}}
{{- if .Values.existingSecret }}{{ .Values.existingSecret }}{{ else }}{{ .Release.Name }}-gleamsuite{{ end }}
{{- end }}

{{- define "gleamsuite.scheme" -}}
{{- if .Values.tls.enabled }}https{{ else }}http{{ end }}
{{- end }}

{{- define "gleamsuite.wsScheme" -}}
{{- if .Values.tls.enabled }}wss{{ else }}ws{{ end }}
{{- end }}
