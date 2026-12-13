import ApplicationManagementBoard from '../components/ApplicationManagementBoard.jsx';

export default function LeaveManagement() {
  return (
    <ApplicationManagementBoard
      mode="leave"
      pageTitle="Leave Management"
      pageSubtitle="Manage trainee leave applications, approvals, departures, and returns with dedicated Leave QR self-service."
      apiSlug="leave-applications"
      qrTitle="LEAVE QR"
      qrDescription="Scan this QR code to submit your application."
      appRoute="/trainee-application/leave"
      qrFilename="leave-qr-code.png"
      createButtonLabel="Add Leave Application"
      kpiCards={[
        { key: 'total', label: 'Total Leave Applications', color: '#5B21B6', icon: 'calendarX' },
        { key: 'pending', label: 'Pending Applications', color: '#D97706', icon: 'alert' },
        { key: 'approved', label: 'Approved Applications', color: '#2563EB', icon: 'checkSquare' },
        { key: 'rejected', label: 'Rejected Applications', color: '#DC2626', icon: 'x' },
        { key: 'onLeave', label: 'Currently on Leave', color: '#7C3AED', icon: 'users' },
        { key: 'returned', label: 'Returned Trainees', color: '#16A34A', icon: 'check' },
        { key: 'overdue', label: 'Overdue Trainees', color: '#B91C1C', icon: 'alert' },
      ]}
      statusOptions={[
        { value: 'PENDING', label: 'Pending' },
        { value: 'APPROVED', label: 'Approved' },
        { value: 'REJECTED', label: 'Rejected' },
        { value: 'ON LEAVE', label: 'On Leave' },
        { value: 'RETURNED', label: 'Returned' },
        { value: 'OVERDUE', label: 'Overdue' },
      ]}
    />
  );
}
