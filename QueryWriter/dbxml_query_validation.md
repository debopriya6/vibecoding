URL: https://otmgtm-test-feesers.otmgtm.us-ashburn-1.ocs.oraclecloud.com/GC3/glog.integration.servlet.DBXMLServlet?command=xmlExport
Username: FFD.INTEGRATION_REST
Password: Changeme@123
Authorization: Basic Auth

Valid Table joining path:
1. SHIPMENT and ORDER Release:
    a.ORDER_MOVEMENT
    b. SHIPMENT, SHIPMENT_S_EQUIPMENT_JOIN, S_EQUIPMENT_S_SHIP_UNIT_JOIN, S_SHIP_UNIT_LINE
    c. SHIPMENT_STOP, SHIPMENT_STOP_D, S_SHIP_UNIT_LINE

2. SHIPMENT and OB_ORDER_BASE:
    a. ORDER_RELEASE_LINE, ORDER_MOVEMENT, ORDER_RELEASE
    b. SHIPMENT, SHIPMENT_S_EQUIPMENT_JOIN, S_EQUIPMENT_S_SHIP_UNIT_JOIN, S_SHIP_UNIT_LINE, ORDER_RELEASE_LINE
    c. SHIPMENT_STOP, SHIPMENT_STOP_D, S_SHIP_UNIT_LINE,ORDER_RELEASE_LINE

3. ORDER_RELEASE and OB_ORDER_BASE
    a. ORDER_RELEASE_LINE
    b. SHIP_UNIT_LINE


TESTING_METHOD:

<sql2xml>
    <Query>
        <RootName>INT_ROW</RootName>
        <Statement> 
            <---Query---->
        </Statement>
    </Query>
</sql2xml>
