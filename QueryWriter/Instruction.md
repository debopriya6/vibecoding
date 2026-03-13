Directory to Refer: QueryWriter/data_dictionary/json/data_dict

Scope:
1. Create a program, that will be able to form a Oracle query when a start and end table is provided.
2. The application should have an UI, scope od UI is provided below.
3. The table join rules are provided below. 

App UI:
1. There should be start and end table, where start table is the table from where the query needs to devire the end table. For example: Start Table = Order_release, end table = shipment will imply I want to a query to find the shipment from Order_release.
2. The query should be displayed in a pane below and should have a copy option. 
3. There should be an option for the user to select column names from the joining tables and that should be part of the select statement. 
4. Use logical alias names with lengths between 2 and 6 characters using the initials of the table, for example, ORE for Order_release, SS for SHIPMENT_STATUS, sh for shipment, etc. 
5. The UI should have 2 options for 
    a. Assisted query writing, where the users will be provided with the list of probable tables starting from start table and will be provided options for the next tables based on the choices made by the user. The end goal is User is able to pick the tables for the app to write the joins. The tables proposed should be valid tables for joining previous and next tbales converging up to the end table.

    Select Schema
        ↓
    Select Tables
        ↓
    Generate SQL
        ↓
    Select final Columns



    b. Automated Query generation, where the user will just put in the start and end table and the application will come up with the best 10 queries based on the table joining rules provided below. 

    Select Schema
        ↓
    Select Start/End Tables
        ↓
    Generate SQL
        ↓
    Select final Columns
 
   

Table Joining Rules:
1. Write a program that can look into the directory and form a graph for joining 2 tables. 
2. The columns used for joining from start table should be a primary key, usually identitifed by the isnull:"True" and part of the "indices" and the next table for joining should have the same column as a important "Foreign Key", usually isnull:"True" and part of the indices. For example, you should join shipment and shipment_stop or shipment_s_equipment_join or Order_movement instead of using shipment and location for converging towards order_release.
3. Put the learning graph in a json file that should be used by the app to come up with the query. The idea is the learning once and re-apply and re-use the weights/graphs in the future use.

Tools:
1. Use Python as a main code base
2. Make it run on VM/Docker container.
3. Use tools:
    React
    Python
    Material UI


